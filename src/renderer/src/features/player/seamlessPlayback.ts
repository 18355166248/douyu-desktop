import type { StreamPlayback } from '@shared/contracts/stream';
import { attachPlayback } from './playbackSession';
import { PlaybackHealth } from './playbackHealth';
import { releaseBlockedDownload } from './flvTiming';
import { AUTO_RECOVERY_RESET_MS } from './streamStall';

const PREPARE_TIMEOUT_MS = 20_000;
const MAX_RECOVERY_ATTEMPTS = 3;

// Bound the extra network/decoder load when multiple rooms recover together.
let preparing = 0;
const preparationQueue: Array<() => void> = [];
function reservePreparation(start: () => void): () => void {
  let running = false;
  let cancelled = false;
  const run = (): void => {
    if (cancelled) return;
    running = true;
    preparing += 1;
    start();
  };
  preparationQueue.push(run);
  if (preparing < 2) preparationQueue.shift()?.();
  return () => {
    if (cancelled) return;
    cancelled = true;
    const index = preparationQueue.indexOf(run);
    if (index >= 0) preparationQueue.splice(index, 1);
    if (running) preparing -= 1;
    if (preparing < 2) preparationQueue.shift()?.();
  };
}

type Preparation = 'replace' | 'retry' | 'resync';

interface Session {
  health: PlaybackHealth;
  video: HTMLVideoElement;
  source: StreamPlayback;
  dispose: () => void;
  stopWaiting: () => void;
  ready: boolean;
}

interface Options {
  isUserPaused: () => boolean;
  onVideo: (video: HTMLVideoElement | null) => void;
  onSource: (source: StreamPlayback) => void;
  onReady: () => void;
  onPlaying: () => void;
  onWaiting: () => void;
  onPreparing: () => void;
  onRecovering: (message: string) => void;
  onError: (message: string) => void;
  onReplacementError: (message: string, needsReparse: boolean) => void;
  onPlayRejected: () => void;
}

/** Owns the visible video and at most one muted replacement, including its frame gate. */
export class SeamlessPlayback {
  private active: Session | null = null;
  private candidate: Session | null = null;
  private cancelPreparation: (() => void) | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private recoveryAttempts = 0;
  private healthySince: number | null = null;
  private lastResyncAt = -Infinity;
  private generation = 0;
  private destroyed = false;
  private muted = true;
  private volume = 1;

  constructor(
    private readonly container: HTMLElement,
    private readonly options: Options,
  ) {}

  get activeHealth(): PlaybackHealth | null {
    return this.active?.health ?? null;
  }

  setAudio(muted: boolean, volume: number): void {
    this.muted = muted;
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.active) {
      this.active.video.volume = this.volume;
      this.active.video.muted = muted;
    }
  }

  setSource(source: StreamPlayback): void {
    if (this.destroyed) return;
    this.cancelPending();
    this.recoveryAttempts = 0;
    const previous = this.active;
    if (
      previous &&
      (previous.source.platform !== source.platform || previous.source.roomId !== source.roomId)
    ) {
      this.active = null;
      previous.dispose();
    }
    if (!this.active) {
      this.lastResyncAt = -Infinity;
      this.active = this.createSession(source, null);
      this.options.onVideo(this.active.video);
      this.options.onSource(source);
      this.setAudio(this.muted, this.volume);
    } else {
      this.prepare(source, 'replace');
    }
  }

  private cancelPending(): void {
    this.generation += 1;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const candidate = this.candidate;
    this.candidate = null;
    candidate?.dispose();
    const release = this.cancelPreparation;
    this.cancelPreparation = null;
    release?.();
  }

  private prepare(source: StreamPlayback, mode: Preparation): void {
    const generation = this.generation;
    this.options.onPreparing();
    this.cancelPreparation = reservePreparation(() => {
      if (this.destroyed || generation !== this.generation) return;
      this.candidate = this.createSession(source, mode);
    });
  }

  private recover(session: Session, message: string): void {
    if (
      this.destroyed ||
      this.active !== session ||
      this.cancelPreparation ||
      this.retryTimer !== null
    )
      return;
    if (!session.ready) {
      this.options.onError(message);
      return;
    }
    this.healthySince = null;
    if (this.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
      this.options.onError(message);
      return;
    }
    this.recoveryAttempts += 1;
    this.options.onRecovering(message);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.destroyed && this.active === session) this.prepare(session.source, 'retry');
    }, 400 * this.recoveryAttempts);
  }

  private resync(session: Session, message: string): void {
    const now = performance.now();
    if (
      this.destroyed ||
      this.active !== session ||
      !session.ready ||
      this.options.isUserPaused() ||
      this.cancelPreparation ||
      this.retryTimer !== null
    )
      return;
    // 同一地址再次异常时，交给房间级的限频重新解析。
    if (now - this.lastResyncAt < AUTO_RECOVERY_RESET_MS) {
      this.options.onReplacementError(message, true);
      return;
    }
    this.lastResyncAt = now;
    this.options.onRecovering(message);
    this.prepare(session.source, 'resync');
  }

  private reject(session: Session, message: string, mode: Preparation | null): void {
    if (this.candidate !== session) return;
    this.cancelPending();
    this.options.onReplacementError(message, mode === 'resync');
    if (mode === 'retry' && this.active) this.recover(this.active, message);
  }

  private promote(session: Session): void {
    if (this.destroyed || this.candidate !== session) return;
    const previous = this.active;
    session.stopWaiting();
    session.ready = true;
    // Change picture and audio ownership in the same task; never play two audio tracks.
    if (previous) previous.video.muted = true;
    if (this.options.isUserPaused()) session.video.pause();
    session.video.style.opacity = '1';
    this.active = session;
    this.candidate = null;
    this.healthySince = null;
    this.setAudio(this.muted, this.volume);
    this.options.onVideo(session.video);
    this.options.onSource(session.source);
    this.options.onReady();
    if (!session.video.paused) this.options.onPlaying();
    else this.options.onWaiting();
    previous?.dispose();
    const release = this.cancelPreparation;
    this.cancelPreparation = null;
    release?.();
  }

  private createSession(source: StreamPlayback, mode: Preparation | null): Session {
    const hidden = mode !== null;
    const video = document.createElement('video');
    video.className = 'video';
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true;
    video.style.opacity = hidden ? '0' : '1';
    this.container.appendChild(video);
    let disposed = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let connectionTimer: ReturnType<typeof setInterval> | undefined;
    let frame: number | undefined;
    let frameReady = false;
    let previousTime: number | undefined;
    const session: Session = {
      health: new PlaybackHealth((message) => this.resync(session, message)),
      video,
      source,
      ready: false,
      dispose: () => {},
      stopWaiting: () => {
        clearTimeout(timeout);
        clearInterval(connectionTimer);
        if (frame !== undefined) video.cancelVideoFrameCallback(frame);
        frame = undefined;
      },
    };
    const current = (): boolean => !disposed && this.active === session;
    const tryPromote = (): boolean => {
      if (
        !disposed &&
        this.candidate === session &&
        frameReady &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        !video.seeking &&
        !video.ended &&
        (!video.paused || this.options.isUserPaused())
      ) {
        this.promote(session);
        return true;
      }
      return false;
    };
    const ready = (): void => {
      if (tryPromote()) return;
      if (!current()) return;
      session.ready = true;
      this.options.onReady();
    };
    const playing = (): void => {
      if (tryPromote()) return;
      if (!current()) return;
      if (this.options.isUserPaused()) {
        video.pause();
        return;
      }
      ready();
      this.options.onPlaying();
    };
    const waiting = (): void => {
      frameReady = false;
      previousTime = undefined;
      if (current()) {
        this.healthySince = null;
        this.options.onWaiting();
      }
    };
    const progress = (): void => {
      if (!current() || video.paused || video.seeking) return;
      this.healthySince ??= video.currentTime;
      if (video.currentTime - this.healthySince >= 10) this.recoveryAttempts = 0;
    };
    const fallbackFrame = (): void => {
      if (
        typeof video.requestVideoFrameCallback !== 'function' &&
        video.readyState >= 2 &&
        video.videoWidth > 0
      ) {
        frameReady = true;
        tryPromote();
      }
    };
    const events = {
      canplay: ready,
      playing,
      waiting,
      seeking: waiting,
      pause: waiting,
      ended: waiting,
      timeupdate: progress,
      loadeddata: fallbackFrame,
    };
    for (const [event, handler] of Object.entries(events)) video.addEventListener(event, handler);
    if (hidden) {
      if (
        source.format === 'flv' &&
        performance.now() - this.lastResyncAt < AUTO_RECOVERY_RESET_MS
      ) {
        connectionTimer = setInterval(() => {
          if (
            this.active &&
            this.candidate === session &&
            video.readyState === 0 &&
            !this.options.isUserPaused()
          ) {
            releaseBlockedDownload(this.active.video, video, source.url);
          }
        }, 2_500);
      }
      if (typeof video.requestVideoFrameCallback === 'function') {
        const checkFrame: VideoFrameRequestCallback = (_, metadata) => {
          frame = undefined;
          if (disposed || this.candidate !== session) return;
          if (!metadata) {
            frameReady = true;
          } else {
            const valid = !video.seeking && Math.abs(video.currentTime - metadata.mediaTime) < 0.2;
            frameReady =
              valid &&
              previousTime !== undefined &&
              metadata.mediaTime > previousTime &&
              video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
            previousTime = valid ? metadata.mediaTime : undefined;
          }
          if (!tryPromote()) frame = video.requestVideoFrameCallback(checkFrame);
        };
        frame = video.requestVideoFrameCallback(checkFrame);
      }
      timeout = setTimeout(
        () => this.reject(session, '新直播流加载超时，已保留原画面', mode),
        PREPARE_TIMEOUT_MS,
      );
    }
    const fail = (message: string): void => {
      if (disposed) return;
      if (this.candidate === session) this.reject(session, message, mode);
      else this.recover(session, message);
    };
    const detach = attachPlayback(video, source, {
      // The hidden video decodes muted even while the visible player is paused.
      isUserPaused: () => this.active === session && this.options.isUserPaused(),
      onRecoveryRequired: fail,
      onAudioGap: (gap) => {
        if (current()) session.health.audioGap(performance.now(), gap, this.options.isUserPaused());
      },
      onError: fail,
      onPlayRejected: () => {
        if (this.candidate === session)
          this.reject(session, '新直播流无法自动播放，已保留原画面', mode);
        else if (current()) this.options.onPlayRejected();
      },
    });
    session.dispose = () => {
      if (disposed) return;
      disposed = true;
      session.stopWaiting();
      for (const [event, handler] of Object.entries(events))
        video.removeEventListener(event, handler);
      detach();
      video.remove();
    };
    return session;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelPending();
    this.active?.dispose();
    this.active = null;
    this.options.onVideo(null);
  }
}
