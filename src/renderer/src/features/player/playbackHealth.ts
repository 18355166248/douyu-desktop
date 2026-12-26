import { AudioTimeline } from './audioTimeline';
import type { AudioGap } from './audioTimeline';

const CLOCK_DRIFT_MS = 250;
const DRIFT_DURATION_MS = 2_000;
const REBUFFER_MS = 500;
const STABLE_PLAYBACK_MS = 2_000;

/** One media timeline. Frame PTS measures rendering lag, not the content of the audio. */
export class PlaybackHealth {
  frameLagMs: number | null = null;
  readonly audio = new AudioTimeline();
  waits = 0;
  seeks = 0;
  private driftSince = 0;
  private driftFrames = 0;
  private previousFrameAt = -Infinity;
  private firstFrameAt: number | null = null;
  private waitingAt: number | null = null;

  constructor(private readonly resync: (reason: string) => void) {}

  reset(): void {
    this.audio.reset();
    this.resetFrameClock();
  }

  private resetFrameClock(): void {
    this.firstFrameAt = null;
    this.waitingAt = null;
    this.previousFrameAt = -Infinity;
    this.frameLagMs = null;
    this.driftFrames = 0;
  }

  resume(now: number): void {
    this.audio.resume(now);
    this.resetFrameClock();
  }

  interrupt(now: number, seeking: boolean): void {
    this.audio.interrupt(now, seeking);
    if (seeking) {
      this.seeks++;
      this.resetFrameClock();
      return;
    }
    this.waits++;
    this.driftFrames = 0;
    this.frameLagMs = null;
    if (this.firstFrameAt !== null && now - this.firstFrameAt >= STABLE_PLAYBACK_MS)
      this.waitingAt ??= now;
  }

  playing(now: number): void {
    const start = this.waitingAt;
    this.waitingAt = null;
    if (start === null || now - start < REBUFFER_MS) return;
    // 缓冲耗尽后两条轨道可能继续正常报时，单靠帧时间戳无法判断内容是否仍同步。
    this.reset();
    this.resync('直播缓冲 ' + Math.round(now - start) + ' ms 后恢复播放');
  }

  audioGap(now: number, gap: AudioGap, deferred: boolean): void {
    this.audio.record(now, gap, deferred);
  }

  frame(now: number, pts: number, lagMs: number): void {
    if (!Number.isFinite(pts) || !Number.isFinite(lagMs)) return;
    this.firstFrameAt ??= now;
    const problem = this.audio.observe(now, pts);
    if (problem) {
      this.reset();
      this.resync(problem);
      return;
    }
    const previousLag = this.frameLagMs;
    this.frameLagMs = lagMs;
    if (Math.abs(lagMs) < CLOCK_DRIFT_MS) {
      this.driftFrames = 0;
      return;
    }
    if (now - this.previousFrameAt > 500 || previousLag === null || previousLag * lagMs < 0) {
      this.driftFrames = 0;
    }
    this.previousFrameAt = now;
    if (this.driftFrames++ === 0) this.driftSince = now;
    if (this.driftFrames >= 8 && now - this.driftSince >= DRIFT_DURATION_MS) {
      this.driftFrames = 0;
      this.resync('画面与播放时钟持续偏离（' + lagMs + ' ms）');
    }
  }
}
