const CLOCK_DRIFT_MS = 250;
const DRIFT_DURATION_MS = 2_000;
const GAP_WINDOW_MS = 8_000;

export interface AudioGap {
  atMs: number;
  correctionMs: number;
}

/** One media timeline. Frame PTS measures rendering lag, not the content of the audio. */
export class PlaybackHealth {
  frameLagMs: number | null = null;
  lastAudioGapMs: number | null = null;
  waits = 0;
  seeks = 0;
  private interruptionAt = -Infinity;
  private pending: (AudioGap & { received: number; paused: boolean }) | null = null;
  private lastPts: number | null = null;
  private driftSince = 0;
  private driftFrames = 0;
  private previousFrameAt = -Infinity;

  constructor(private readonly resync: (reason: string) => void) {}

  reset(): void {
    this.interruptionAt = this.previousFrameAt = -Infinity;
    this.pending = null;
    this.lastPts = null;
    this.frameLagMs = null;
    this.driftFrames = 0;
  }

  resume(now: number): void {
    const gap = this.pending;
    this.reset();
    if (gap?.paused) {
      this.interruptionAt = now;
      this.pending = { ...gap, received: now, paused: false };
    }
  }

  interrupt(now: number, seeking: boolean): void {
    if (seeking) this.seeks++;
    else this.waits++;
    if (seeking) this.lastPts = null;
    this.interruptionAt = now;
    this.frameLagMs = null;
    this.driftFrames = 0;
  }

  audioGap(now: number, gap: AudioGap, paused: boolean): void {
    if (Math.abs(gap.correctionMs) < CLOCK_DRIFT_MS) return;
    // 音频重叠会连续上报丢帧，保留同一次异常中最大的修正量。
    if (
      this.pending &&
      now - this.pending.received < 500 &&
      Math.abs(this.pending.correctionMs) > Math.abs(gap.correctionMs)
    )
      return;
    this.lastAudioGapMs = gap.correctionMs;
    this.pending = { ...gap, received: now, paused };
  }

  private checkGap(now: number, pts: number): void {
    const previous = this.lastPts;
    this.lastPts = pts;
    const gap = this.pending;
    if (!gap) return;
    if (now - gap.received > GAP_WINDOW_MS) {
      this.pending = null;
      return;
    }
    // 解封装可能领先播放几秒。等播放到缺口，排除音视频一起向前跳的情况。
    const { atMs, correctionMs } = gap;
    if (
      previous !== null &&
      correctionMs > 0 &&
      Math.abs(previous - atMs) < 150 &&
      Math.abs(pts - previous - correctionMs) < 120
    ) {
      this.pending = null;
      return;
    }
    if (
      pts >= atMs + Math.max(0, correctionMs) &&
      Math.abs(this.interruptionAt - gap.received) <= GAP_WINDOW_MS
    ) {
      this.pending = null;
      this.resync('缓冲或跳转前后音频时间戳异常（' + correctionMs + ' ms）');
    }
  }

  frame(now: number, pts: number, lagMs: number): void {
    if (!Number.isFinite(pts) || !Number.isFinite(lagMs)) return;
    this.checkGap(now, pts);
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
