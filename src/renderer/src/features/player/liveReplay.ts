import { resumeLivePlayback } from './resumeLivePlayback';

export const REPLAY_SECONDS = 60;
const SEEK_MARGIN = 0.15;

interface ReplayRange {
  start: number;
  edge: number;
  position: number;
}

export class LiveReplay {
  private clock: { time: number; at: number } | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(readonly video: HTMLVideoElement) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly isActive = () => this.clock !== null;

  private setClock(next: typeof this.clock): void {
    const changed = Boolean(next) !== this.isActive();
    this.clock = next;
    if (changed) this.listeners.forEach((listener) => listener());
  }

  range(): ReplayRange | null {
    const { buffered, currentTime } = this.video;
    const i = buffered.length - 1;
    if (i < 0 || !Number.isFinite(currentTime)) return null;
    // 切片断流时媒体时钟可能已经越过残留的旧缓冲，不能把旧片段当作直播边缘。
    if (currentTime > buffered.end(i) || currentTime < buffered.start(i)) return null;
    const first = buffered.start(i) + SEEK_MARGIN;
    const last = buffered.end(i) - SEEK_MARGIN;
    if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first) return null;
    // HLS 按分片追加，缓冲尾部会跳动。用进入回看时的播放时钟估算原直播位置。
    const estimated = this.clock
      ? this.clock.time + (performance.now() - this.clock.at) / 1000
      : currentTime;
    const edge =
      this.video.paused && !this.clock
        ? Math.min(last, Math.max(currentTime, last - 2))
        : Math.min(last, estimated);
    const start = Math.max(first, edge - REPLAY_SECONDS);
    if (edge <= start) return null;
    return { start, edge, position: Math.min(edge, Math.max(start, currentTime)) };
  }

  move(seconds: number): boolean {
    const range = this.range();
    if (!range) return false;
    return this.seek(range.edge - range.position - seconds);
  }

  seek(secondsBehind: number): boolean {
    if (!Number.isFinite(secondsBehind)) return false;
    if (secondsBehind < 0.5) {
      this.goLive();
      return true;
    }
    const range = this.range();
    if (!range || range.edge - range.start < 0.5) return false;
    const position = Math.max(range.start, range.edge - secondsBehind);
    if (position >= range.edge) return false;
    if (!this.clock) this.setClock({ time: range.edge, at: performance.now() });
    this.video.currentTime = position;
    return true;
  }

  resume(): void {
    if (!this.clock) {
      resumeLivePlayback(this.video);
      return;
    }
    const range = this.range();
    if (!range) this.goLive();
    else if (this.video.currentTime < range.start) this.video.currentTime = range.start;
  }

  goLive(): void {
    this.setClock(null);
    resumeLivePlayback(this.video);
  }

  checkPosition(): void {
    if (!this.clock || this.video.paused || this.video.seeking) return;
    const range = this.range();
    if (!range || range.edge - this.video.currentTime < 0.35) this.goLive();
    else if (this.video.currentTime < range.start - 1) this.video.currentTime = range.start;
  }
}
