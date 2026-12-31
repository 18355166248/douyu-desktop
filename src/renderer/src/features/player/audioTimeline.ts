const CORRELATION_MS = 8_000;
const HISTORY_MS = 90_000;
const SINGLE_GAP_MS = 250;
const TOTAL_ADJUSTMENT_MS = 200;
const CONFIRM_MS = 500;

export interface AudioGap {
  atMs: number;
  correctionMs: number;
  adjustedMs?: number;
}

interface PendingGap extends AudioGap {
  received: number;
  deferred: boolean;
}

/** 将解封装时的音频修正与同一时间点实际呈现的视频帧配对。 */
export class AudioTimeline {
  lastGapMs: number | null = null;
  filteredAacPackets = 0;
  droppedAacFrames = 0;
  private interruptionAt = -Infinity;
  private lastPts: number | null = null;
  private frameDuration = 33;
  private pending: PendingGap[] = [];
  private history: Array<{ time: number; ms: number }> = [];
  private suspectSince: number | null = null;

  get adjustedMs(): number {
    return Math.round(this.history.reduce((sum, entry) => sum + entry.ms, 0));
  }

  reset(): void {
    this.interruptionAt = -Infinity;
    this.pending = [];
    this.history = [];
    this.lastPts = null;
    this.frameDuration = 33;
    this.suspectSince = null;
  }

  resume(now: number): void {
    const buffered = this.pending.filter((gap) => gap.deferred);
    this.reset();
    if (!buffered.length) return;
    this.interruptionAt = now;
    this.pending = buffered.map((gap) => ({ ...gap, received: now, deferred: false }));
  }

  interrupt(now: number, seeking: boolean): void {
    this.interruptionAt = now;
    this.suspectSince = null;
    if (seeking) this.lastPts = null;
  }

  record(now: number, gap: AudioGap, deferred: boolean): void {
    // 单次丢帧日志计一次，不能把重复包含后续帧的时间戳差值当作丢帧时长。
    if (gap.adjustedMs !== undefined && gap.adjustedMs < 0) this.droppedAacFrames++;
    if (gap.adjustedMs === undefined && Math.abs(gap.correctionMs) < SINGLE_GAP_MS) return;
    const last = this.pending.at(-1);
    if (last && last.atMs === gap.atMs && last.correctionMs < 0 && gap.correctionMs < 0) {
      last.correctionMs = Math.min(last.correctionMs, gap.correctionMs);
      if (last.adjustedMs !== undefined && gap.adjustedMs !== undefined)
        last.adjustedMs += gap.adjustedMs;
      this.lastGapMs = last.correctionMs;
      return;
    }
    this.lastGapMs = gap.correctionMs;
    if (this.pending.length >= 128) this.pending.shift();
    this.pending.push({ ...gap, received: now, deferred });
  }

  private account(now: number, ms: number): void {
    if (ms > 0) {
      this.history.push({ time: now, ms });
      return;
    }
    // 规律丢弃单个重叠帧只抵消已补入的时长，避免长期负值掩盖后来的声音延迟。
    while (ms < 0 && this.history.length) {
      const first = this.history[0]!;
      const removed = Math.min(first.ms, -ms);
      first.ms -= removed;
      ms += removed;
      if (!first.ms) this.history.shift();
    }
  }

  observe(now: number, pts: number): string | null {
    const previous = this.lastPts;
    this.lastPts = pts;
    const step = previous === null ? 0 : pts - previous;
    if (step > 5 && step < 70) this.frameDuration = this.frameDuration * 0.8 + step * 0.2;
    while (this.history.length && now - this.history[0]!.time > HISTORY_MS) {
      this.history.shift();
      this.suspectSince = null;
    }

    while (this.pending.length) {
      const gap = this.pending[0]!;
      const { atMs, correctionMs, received } = gap;
      if (now - received > CORRELATION_MS) {
        this.pending.shift();
        continue;
      }
      // 同时缺少画面和声音时，补静音是在保持同步，不应累计为单轨偏移。
      if (
        previous !== null &&
        correctionMs > 0 &&
        Math.abs(previous - atMs) < 150 &&
        Math.abs(step - this.frameDuration - correctionMs) < Math.min(120, correctionMs * 0.45)
      ) {
        this.pending.shift();
        continue;
      }
      if (pts < atMs + Math.max(0, correctionMs)) break;
      this.pending.shift();
      const interrupted = Math.abs(this.interruptionAt - received) <= CORRELATION_MS;
      if (interrupted && Math.abs(correctionMs) >= SINGLE_GAP_MS) {
        return '缓冲或跳转前后音频时间戳异常（' + correctionMs + ' ms）';
      }
      if (previous === null && !interrupted) continue;
      this.account(now, gap.adjustedMs ?? correctionMs);
    }

    const total = this.adjustedMs;
    const threshold = this.history.length > 1 ? TOTAL_ADJUSTMENT_MS : SINGLE_GAP_MS;
    if (total < threshold) {
      this.suspectSince = null;
      return null;
    }
    this.suspectSince ??= now;
    if (now - this.suspectSince < CONFIRM_MS) return null;
    return '音频时间戳累计修正 ' + total + ' ms，重新同步直播';
  }
}
