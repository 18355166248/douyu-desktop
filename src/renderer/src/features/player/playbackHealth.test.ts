import { describe, expect, it } from 'vitest';
import { parseAudioGap } from './flvTiming';
import { PlaybackHealth } from './playbackHealth';

const gap =
  'originalDts: 8500 ms, curRefDts: 7999.999 ms, dtsCorrection: 500 ms, generate: 23 frames';
const overlap =
  'Dropping 1 audio frame (originalDts: 7500 ms ,curRefDts: 8000 ms)  due to dtsCorrection: -500.1 ms overlap.';

function timeline() {
  const reasons: string[] = [];
  const health = new PlaybackHealth((reason) => reasons.push(reason));
  return { health, reasons };
}

describe('播放时间戳与视频帧联合检测', () => {
  it('解封装领先播放时，在画面经过音频缺口后只恢复一次', () => {
    const { health, reasons } = timeline();
    health.interrupt(7_500, false);
    health.audioGap(10_300, parseAudioGap(gap)!, false);
    for (let pts = 6900; pts < 8500; pts += 40) health.frame(pts + 3400, pts, 16);
    expect(reasons).toEqual([]);
    health.frame(11_900, 8500, 16);
    health.frame(11_940, 8540, 16);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain('500 ms');
  });

  it('同一时间点音视频共同跳变、其他房间单独缓冲均不重连', () => {
    const a = timeline();
    const b = timeline();
    a.health.interrupt(7000, false);
    b.health.interrupt(7000, false);
    a.health.audioGap(10_000, parseAudioGap(gap)!, false);
    for (const pts of [7960, 8520, 8560]) {
      a.health.frame(pts + 3000, pts, 0);
      b.health.frame(pts + 3000, pts, 0);
    }
    expect(a.reasons).toEqual([]);
    expect(b.reasons).toEqual([]);
  });

  it('暂停期间的重叠音频留到继续播放时处理，保留最大的修正量', () => {
    const { health, reasons } = timeline();
    health.audioGap(8000, parseAudioGap(overlap)!, true);
    health.audioGap(8010, { atMs: 8000, correctionMs: -300 }, true);
    expect(reasons).toEqual([]);
    health.resume(30_000);
    health.interrupt(30_010, true);
    health.frame(30_100, 28_000, 0);
    expect(reasons[0]).toContain('-500 ms');
    expect(health.seeks).toBe(1);
  });

  it('忽略无关日志、无卡顿的修正、过期记录和重置前的事件', () => {
    expect(parseAudioGap('MediaSource onSourceOpen')).toBeNull();
    const { health, reasons } = timeline();
    health.audioGap(10, parseAudioGap(gap)!, false);
    health.frame(20, 8500, 0);
    health.interrupt(10_000, false);
    health.frame(10_100, 9000, 0);
    health.audioGap(10_200, parseAudioGap(gap)!, false);
    health.reset();
    health.frame(10_300, 9200, 0);
    expect(reasons).toEqual([]);
  });

  it.each([-350, 350])('仅连续同方向偏移达到两秒才恢复（%i ms）', (lag) => {
    const { health, reasons } = timeline();
    for (let t = 0; t < 3000; t += 100) health.frame(t, t, t % 200 ? lag : -lag);
    health.interrupt(3000, true);
    for (let t = 3000; t < 5000; t += 100) health.frame(t, t, lag);
    expect(reasons).toEqual([]);
    health.frame(5000, 5000, lag);
    expect(reasons).toHaveLength(1);
  });
});
