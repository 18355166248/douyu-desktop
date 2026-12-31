import type Hls from 'hls.js';
import type { HlsConfig } from 'hls.js';
import type mpegts from 'mpegts.js';
import type { StreamPlayback } from '@shared/contracts/stream';
import { REPLAY_SECONDS, type LiveReplay } from './liveReplay';
import { resumeLivePlayback } from './resumeLivePlayback';
import { observeFlvTiming } from './flvTiming';
import type { AudioGap } from './audioTimeline';

export type RecoveryCause = 'media' | 'connection' | 'expired';

interface PlaybackSessionOptions {
  replay?: LiveReplay;
  audioAdvanceMs?: number;
  isUserPaused: () => boolean;
  onError: (message: string) => void;
  onRecovering?: (message: string) => void;
  onPlayRejected?: () => void;
  onAudioGap?: (gap: AudioGap) => void;
  onFilteredAac?: (count: number) => void;
  // A visible session can delegate recovery to a second media element.
  onRecoveryRequired?: (message: string, cause?: RecoveryCause) => void;
}

/** Owns one media element attachment, including deferred imports and all retries. */
export function attachPlayback(
  video: HTMLVideoElement,
  playback: StreamPlayback,
  options: PlaybackSessionOptions,
): () => void {
  let disposed = false;
  let failed = false;
  let hls: Hls | null = null;
  let flv: ReturnType<typeof mpegts.createPlayer> | null = null;
  let stopTiming: (() => void) | undefined;
  const advanceMs = options.audioAdvanceMs ?? 0;
  let advanceApplied = advanceMs === 0;
  // 仅在新连接开始时调整独立音轨，避免改写正在播放的时间轴产生空洞。
  const applyAdvance = (buffer: SourceBuffer | undefined): void => {
    if (advanceApplied || !buffer || buffer.updating || buffer.buffered.length) return;
    try {
      buffer.timestampOffset = -advanceMs / 1000;
      advanceApplied = true;
    } catch {
      // loadeddata 时拒绝未能完成校准的候选连接，保留原画面。
    }
  };
  let recoveryAttempts = 0;
  let recoverNativeError: (() => void) | null = null;
  let healthySince: number | null = null;
  let initialBufferChecked = false;
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;

  const play = (): void => {
    if (disposed || failed || options.isUserPaused()) return;
    void video.play().catch((error: unknown) => {
      // 重建媒体源导致的 AbortError 仍交给 canplay/loadeddata 重试，不能关闭卡顿恢复。
      if (
        !disposed &&
        !failed &&
        !options.isUserPaused() &&
        error instanceof Error &&
        error.name === 'NotAllowedError'
      ) {
        options.onPlayRejected?.();
      }
    });
  };
  const resumeWhenReady = (): void => {
    if (video.paused) play();
  };
  const resetHealthyWindow = (): void => {
    healthySince = null;
  };
  const trackPlayback = (): void => {
    if (video.paused || video.seeking) {
      resetHealthyWindow();
      return;
    }
    const replay = options.replay;
    if (replay && !failed) {
      replay.checkPosition();
      if (flv && !replay.isActive()) {
        const ranges = video.buffered;
        if (ranges.length && video.readyState >= 3) {
          const ahead = ranges.end(ranges.length - 1) - video.currentTime;
          // CDN 首次可能一次下发数秒历史内容。只在起播时收紧阈值，保留正常播放的抗抖缓冲。
          if (ahead > 8 || (!initialBufferChecked && ahead > 4)) resumeLivePlayback(video);
          if (video.currentTime >= 2) initialBufferChecked = true;
        }
      }
    }
    healthySince ??= video.currentTime;
    // A parsed manifest says nothing about whether its segments are playable.
    // Only replenish the retry budget after media has actually advanced.
    if (video.currentTime - healthySince >= 10) recoveryAttempts = 0;
  };
  const destroyPlayers = (): void => {
    stopTiming?.();
    stopTiming = undefined;
    const currentHls = hls;
    hls = null;
    currentHls?.destroy();
    const currentFlv = flv;
    flv = null;
    if (currentFlv) {
      currentFlv.pause();
      currentFlv.unload();
      currentFlv.detachMediaElement();
      currentFlv.destroy();
    }
  };
  const fail = (message: string, cause?: RecoveryCause): void => {
    if (disposed || failed) return;
    failed = true;
    for (const timer of retryTimers) clearTimeout(timer);
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    recoveryTimer = null;
    if (options.onRecoveryRequired) {
      // Stop this session's asynchronous work, but retain its media/buffer until handoff.
      options.onRecoveryRequired(message, cause);
      return;
    }
    destroyPlayers();
    options.onError(message);
  };

  // 原生解码错误与播放器错误共用同一恢复预算，避免 UI 抢先重新解析打断内部恢复。
  const onNativeError = (): void => {
    if (disposed || failed || !video.error) return;
    if (recoverNativeError) recoverNativeError();
    else fail('视频加载失败，请重新解析');
  };
  const checkAdvance = (): void => {
    if (!advanceApplied) fail('当前直播流不支持声音提前，已保留原连接');
  };
  video.addEventListener('error', onNativeError);
  if (advanceMs) video.addEventListener('loadeddata', checkAdvance, true);
  video.addEventListener('canplay', resumeWhenReady);
  video.addEventListener('loadeddata', resumeWhenReady);
  video.addEventListener('timeupdate', trackPlayback);
  video.addEventListener('waiting', resetHealthyWindow);
  video.addEventListener('seeking', resetHealthyWindow);
  const retryTimers = [800, 2_000, 4_000].map((delay) => setTimeout(resumeWhenReady, delay));

  const start = async (): Promise<void> => {
    if (playback.format === 'hls' || playback.url.includes('.m3u8')) {
      const library = await import('hls.js');
      const Hls = library.default;
      if (disposed || failed) return;
      if (Hls.isSupported()) {
        const config: Partial<HlsConfig> = {
          enableWorker: true,
          lowLatencyMode: true,
          backBufferLength: options.replay ? REPLAY_SECONDS + 5 : 30,
          maxBufferLength: options.replay ? REPLAY_SECONDS + 15 : 30,
        };
        if (advanceMs) {
          const { BufferController } = library;
          let separateAudio = false;
          // HLS 每个分片都可能重设时间基准，须在缓冲控制器读取 offset 前叠加校准值。
          config.bufferController = class extends BufferController {
            constructor(...args: ConstructorParameters<typeof BufferController>) {
              args[0].on(Hls.Events.BUFFER_CREATED, (_, { tracks }) => {
                separateAudio = tracks.audio?.container === 'audio/mp4';
              });
              args[0].on(Hls.Events.BUFFER_APPENDING, (_, segment) => {
                if (!separateAudio || segment.type !== 'audio' || segment.frag.sn === 'initSegment')
                  return;
                segment.offset = (segment.offset ?? 0) - advanceMs / 1000;
                advanceApplied = true;
              });
              super(...args);
            }
          };
        }
        hls = new Hls(config);
        hls.on(Hls.Events.MANIFEST_PARSED, play);
        let pendingRecoveryType: string | null = null;
        const recoverHls = (type: string): void => {
          if (disposed || failed || !hls) return;
          if (options.onRecoveryRequired) {
            fail('HLS 连接中断或解码异常');
            return;
          }
          resetHealthyWindow();
          if (type !== Hls.ErrorTypes.NETWORK_ERROR && type !== Hls.ErrorTypes.MEDIA_ERROR) {
            fail('HLS 播放失败，请尝试重新解析');
            return;
          }
          if (recoveryTimer !== null) {
            // A media element error must rebuild MSE; a manifest reload alone cannot fix it.
            if (type === Hls.ErrorTypes.MEDIA_ERROR) pendingRecoveryType = type;
            return;
          }
          if (recoveryAttempts >= 3) {
            fail('HLS 播放失败，请重新解析');
            return;
          }
          options.onRecovering?.(
            type === Hls.ErrorTypes.MEDIA_ERROR ? 'HLS 解码异常' : 'HLS 网络异常',
          );
          recoveryAttempts += 1;
          pendingRecoveryType = type;
          recoveryTimer = setTimeout(() => {
            recoveryTimer = null;
            const recoveryType = pendingRecoveryType;
            pendingRecoveryType = null;
            if (disposed || failed || !hls) return;
            try {
              if (recoveryType === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
              else {
                hls.loadSource(playback.url);
                hls.startLoad();
              }
            } catch {
              fail('HLS 重连失败，请重新解析');
            }
          }, 400 * recoveryAttempts);
        };
        recoverNativeError = () => recoverHls(Hls.ErrorTypes.MEDIA_ERROR);
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) recoverHls(data.type);
        });
        hls.loadSource(playback.url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = playback.url;
        play();
      } else fail('当前环境不支持 HLS');
    } else {
      const { default: mpegts } = await import('mpegts.js');
      if (disposed || failed) return;
      if (!mpegts.isSupported()) {
        fail('当前环境不支持 FLV');
        return;
      }
      const connectFlv = (): void => {
        if (disposed || failed) return;
        initialBufferChecked = false;
        // 重连时重建 MSE，避免把新连接的时间戳接到旧音视频缓冲上。
        destroyPlayers();
        const config: mpegts.Config & { filterDouyuAac: boolean } = {
          filterDouyuAac: playback.platform === 'douyu',
          enableWorker: true,
          // 直播稳定性优先：保留网络抖动缓冲，单位为字节。
          enableStashBuffer: true,
          stashInitialSize: 128 * 1024,
          // 支持回看的播放器在 timeupdate 中按播放模式追帧，避免库强制跳回直播。
          liveBufferLatencyChasing: !options.replay,
          autoCleanupMinBackwardDuration: REPLAY_SECONDS + 5,
          autoCleanupMaxBackwardDuration: REPLAY_SECONDS + 15,
          liveBufferLatencyMaxLatency: 8,
          liveBufferLatencyMinRemain: 2,
          lazyLoad: false,
          autoCleanupSourceBuffer: true,
        };
        const player = mpegts.createPlayer(
          { type: 'flv', isLive: true, url: playback.url },
          config,
        );
        flv = player;
        const reconnect = (message: string, cause: RecoveryCause): void => {
          if (disposed || failed || flv !== player || recoveryTimer !== null) return;
          if (options.onRecoveryRequired) {
            fail(message, cause);
            return;
          }
          resetHealthyWindow();
          if (recoveryAttempts >= 3) {
            fail('FLV 播放失败，请尝试重新解析');
            return;
          }
          options.onRecovering?.(message);
          recoveryAttempts += 1;
          recoveryTimer = setTimeout(() => {
            recoveryTimer = null;
            try {
              connectFlv();
            } catch {
              fail('FLV 重连失败，请重新解析');
            }
          }, 400 * recoveryAttempts);
        };
        recoverNativeError = () => reconnect('FLV 视频解码异常', 'media');
        player.attachMediaElement(video);
        player.on(
          mpegts.Events.ERROR,
          (type: string, _detail: string, info?: { code?: number }) => {
            if (!type || type !== mpegts.ErrorTypes.NETWORK_ERROR) {
              reconnect('FLV 解封装或解码异常', 'media');
              return;
            }
            const status = info?.code;
            if (status && [401, 403, 404, 410].includes(status)) {
              reconnect('FLV 地址不可用（HTTP ' + status + '）', 'expired');
              return;
            }
            reconnect('FLV 网络连接中断', 'connection');
          },
        );
        // 直播连接正常 EOF 也意味着后续没有数据，不能只监听 ERROR。
        player.on(mpegts.Events.LOADING_COMPLETE, () =>
          reconnect('FLV 直播连接结束', 'connection'),
        );
        if (options.onAudioGap) {
          stopTiming = observeFlvTiming(
            mpegts,
            player,
            video,
            playback.url,
            options.onAudioGap,
            options.onFilteredAac,
            applyAdvance,
          );
        }
        player.load();
        play();
      };
      connectFlv();
    }
  };
  void start().catch(() => fail('播放器初始化失败，请重新解析'));

  return () => {
    disposed = true;
    for (const timer of retryTimers) clearTimeout(timer);
    if (recoveryTimer !== null) clearTimeout(recoveryTimer);
    video.removeEventListener('error', onNativeError);
    video.removeEventListener('loadeddata', checkAdvance, true);
    video.removeEventListener('canplay', resumeWhenReady);
    video.removeEventListener('loadeddata', resumeWhenReady);
    video.removeEventListener('timeupdate', trackPlayback);
    video.removeEventListener('waiting', resetHealthyWindow);
    video.removeEventListener('seeking', resetHealthyWindow);
    destroyPlayers();
    video.removeAttribute('src');
    video.load();
  };
}
