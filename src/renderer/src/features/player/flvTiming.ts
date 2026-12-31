import type mpegts from 'mpegts.js';
import type { AudioGap } from './audioTimeline';

export function parseAudioGap(message: string, sampleRate?: number): AudioGap | null {
  const match =
    /curRefDts:\s*(-?\d+(?:\.\d+)?)\s*ms.*?dtsCorrection:\s*(-?\d+(?:\.\d+)?)\s*ms/s.exec(message);
  if (!match) return null;
  const atMs = Math.round(Number(match[1]));
  const correctionMs = Math.round(Number(match[2]));
  if (!Number.isFinite(atMs) || !Number.isFinite(correctionMs)) return null;
  if (sampleRate && sampleRate > 0) {
    // 连续丢帧时日志中的修正量会重复包含后续帧，按实际增减的 AAC 帧数计时。
    const frames = correctionMs < 0 ? -1 : Number(/generate: (\d+) frames/.exec(message)?.[1]);
    if (Number.isFinite(frames))
      return { atMs, correctionMs, adjustedMs: (frames * 1024 * 1000) / sampleRate };
  }
  return { atMs, correctionMs };
}

// mpegts.js 1.8 的公共日志没有播放器标识，只读取当前实例的解封装线程。
// 库升级或回退到主线程时，仍保留独立的视频帧检测。
interface WorkerPlayer {
  _player_engine?: {
    _transmuxer?: { _worker?: Worker };
    _mse_controller?: { _sourceBuffers?: { audio?: SourceBuffer } };
  };
}

const downloads = new Map<HTMLVideoElement, { origin: string; worker: Worker }>();

// HTTP/1.1 六路同源长连接可能阻塞替换请求。只停止故障流的下载，保留 MSE 缓冲。
export function releaseBlockedDownload(
  video: HTMLVideoElement,
  candidate: HTMLVideoElement,
  nextUrl: string,
): void {
  const old = downloads.get(video);
  if (
    !old ||
    downloads.has(candidate) ||
    !URL.canParse(nextUrl) ||
    new URL(nextUrl).origin !== old.origin
  )
    return;
  let count = 0;
  for (const download of downloads.values()) {
    if (download.origin === old.origin) count++;
  }
  if (count < 6) return;
  old.worker.postMessage({ cmd: 'stop' });
  downloads.delete(video);
}

export function observeFlvTiming(
  library: typeof mpegts,
  player: ReturnType<typeof mpegts.createPlayer>,
  video: HTMLVideoElement,
  url: string,
  report: (gap: AudioGap) => void,
  onFiltered: ((count: number) => void) | undefined,
  onAudioBuffer: (buffer: SourceBuffer | undefined) => void,
): () => void {
  let worker: Worker | undefined;
  let sampleRate: number | undefined;
  const receive = ({ data }: MessageEvent): void => {
    if (data?.msg === 'douyu_aac_fill' && Number.isSafeInteger(data.data) && data.data > 0) {
      onFiltered?.(data.data);
      return;
    }
    if (data?.msg !== 'logcat_callback' || data.data?.type !== 'warn') return;
    const message = data.data.logcat;
    if (typeof message !== 'string') return;
    const gap = parseAudioGap(message, sampleRate);
    if (gap) report(gap);
  };
  const connect = (info: { audioCodec?: string; audioSampleRate?: number }): void => {
    sampleRate = info.audioCodec?.startsWith('mp4a.') ? info.audioSampleRate : undefined;
    const engine = (player as WorkerPlayer)._player_engine;
    if (sampleRate) onAudioBuffer(engine?._mse_controller?._sourceBuffers?.audio);
    const target = engine?._transmuxer?._worker;
    if (!target || target === worker || !(target instanceof Worker)) return;
    worker?.removeEventListener('message', receive);
    worker = target;
    if (URL.canParse(url)) downloads.set(video, { origin: new URL(url).origin, worker });
    worker.addEventListener('message', receive);
    worker.postMessage({
      cmd: 'logging_config',
      param: { ...library.LoggingControl.getConfig(), enableCallback: true },
    });
  };
  player.on(library.Events.MEDIA_INFO, connect);
  return () => {
    downloads.delete(video);
    player.off(library.Events.MEDIA_INFO, connect);
    worker?.removeEventListener('message', receive);
  };
}
