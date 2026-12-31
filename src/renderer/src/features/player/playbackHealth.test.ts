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
  it('时间戳连续但缓冲耗尽时，只在恢复播放后请求一次新流', () => {
    const { health, reasons } = timeline();
    for (let pts = 0; pts <= 4000; pts += 40) health.frame(pts, pts, 8);
    health.audioGap(
      4020,
      parseAudioGap('curRefDts: 4050 ms, dtsCorrection: -70 ms overlap.', 44_100)!,
      false,
    );
    health.interrupt(4040, false);
    health.interrupt(4400, false);
    expect(reasons).toEqual([]);
    health.playing(4540);
    health.playing(4580);
    health.frame(4620, 4120, 7);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain('500 ms');
    expect(health.audio.adjustedMs).toBe(0);
  });

  it('起播、轻微抖动、手动跳转、暂停恢复和切换视图都不触发换流', () => {
    const { health, reasons } = timeline();
    health.interrupt(10, false);
    health.playing(3000);
    for (let t = 3000; t <= 6000; t += 40) health.frame(t, t - 3000, 8);
    health.interrupt(6100, false);
    health.playing(6599);
    health.interrupt(6700, false);
    health.interrupt(6800, true);
    health.playing(7700);
    for (let t = 8000; t <= 11_000; t += 40) health.frame(t, t, 9);
    health.interrupt(11_200, false);
    health.resume(22_000);
    health.playing(22_500);
    for (let t = 23_000; t <= 26_000; t += 40) health.frame(t, t, 7);
    health.interrupt(26_100, false);
    health.reset();
    health.playing(29_000);
    expect(reasons).toEqual([]);
  });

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

  it('忽略无关日志、缺少上一帧的修正、过期记录和重置前的事件', () => {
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

  it('未发生缓冲也能识别半秒音频跳变，先等待画面确认', () => {
    const { health, reasons } = timeline();
    health.audioGap(7100, parseAudioGap(gap, 48_000)!, false);
    for (let t = 7100; t < 9000; t += 20) health.frame(t, t, 5);
    expect(health.audio.adjustedMs).toBe(491);
    expect(reasons).toEqual([]);
    health.frame(9000, 9000, 5);
    expect(reasons).toHaveLength(1);
    expect(health.audio.adjustedMs).toBe(0);
  });

  it('按 AAC 帧时长累计多次小修正，忽略同位置的视频跳变', () => {
    const { health, reasons } = timeline();
    const paired = timeline();
    for (let n = 1; n <= 4; n++) {
      const at = n * 10_000;
      const entry = parseAudioGap(
        'curRefDts: ' + at + ' ms, dtsCorrection: 65 ms, generate: 3 frames',
        48_000,
      )!;
      for (const item of [health, paired.health]) {
        item.audioGap(at - 300, entry, false);
        item.frame(at, at, 0);
      }
      health.frame(at + 33, at + 33, 0);
      health.frame(at + 66, at + 66, 0);
      paired.health.frame(at + 98, at + 98, 0);
    }
    expect(health.audio.adjustedMs).toBe(256);
    expect(paired.health.audio.adjustedMs).toBe(0);
    health.frame(40_600, 40_600, 0);
    expect(reasons).toHaveLength(1);
    expect(paired.reasons).toEqual([]);
  });

  it('丢弃重叠帧时按实际帧数抵消补帧，超过 90 秒的记录过期', () => {
    const { health, reasons } = timeline();
    health.frame(7000, 7000, 0);
    health.audioGap(
      7100,
      parseAudioGap('curRefDts: 8000 ms, dtsCorrection: 86 ms, generate: 4 frames', 48_000)!,
      false,
    );
    health.frame(8100, 8100, 0);
    for (const ms of [110, 88, 66]) {
      health.audioGap(
        8500,
        parseAudioGap('curRefDts: 9000 ms) due to dtsCorrection: -' + ms + ' ms overlap.', 48_000)!,
        false,
      );
    }
    health.frame(9000, 9000, 0);
    expect(health.audio.adjustedMs).toBe(21);
    expect(health.audio.droppedAacFrames).toBe(3);
    health.frame(100_000, 100_000, 0);
    expect(health.audio.adjustedMs).toBe(0);
    expect(reasons).toEqual([]);
  });

  it('缓冲中读取多条修正，不覆盖尚未播放的前一条', () => {
    const { health, reasons } = timeline();
    health.frame(5000, 5000, 0);
    for (const at of [5500, 6500, 7500]) {
      health.audioGap(5100, { atMs: at, correctionMs: 100, adjustedMs: 85 }, false);
    }
    health.frame(6000, 6000, 0);
    expect(health.audio.adjustedMs).toBe(85);
    health.frame(8000, 8000, 0);
    expect(health.audio.adjustedMs).toBe(255);
    health.frame(8500, 8500, 0);
    expect(reasons).toHaveLength(1);
  });

  it('44.1 kHz 直播周期性丢弃重叠帧时不反复刷新，仍能识别之后的正向跳变', () => {
    const { health, reasons } = timeline();
    for (let time = 1000; time < 65_000; time += 1000) {
      const entry = parseAudioGap(
        'curRefDts: ' + time + ' ms) due to dtsCorrection: -70.5 ms overlap.',
        44_100,
      )!;
      health.audioGap(time, entry, false);
      health.frame(time, time, 8);
    }
    expect(health.audio.adjustedMs).toBe(0);
    expect(health.audio.droppedAacFrames).toBe(64);
    expect(reasons).toEqual([]);
    health.audioGap(65_000, { atMs: 65_000, correctionMs: 500, adjustedMs: 488 }, false);
    health.frame(65_500, 65_500, 5);
    health.frame(66_000, 66_000, 4);
    expect(reasons).toHaveLength(1);
  });

  it('回看期间下载的多次补帧在回到直播后才合并检查', () => {
    const { health, reasons } = timeline();
    for (const atMs of [20_000, 23_000, 26_000]) {
      health.audioGap(atMs, { atMs, correctionMs: 100, adjustedMs: 85 }, true);
    }
    expect(reasons).toEqual([]);
    health.resume(55_000);
    health.interrupt(55_010, true);
    health.frame(55_040, 53_000, 0);
    expect(health.audio.adjustedMs).toBe(255);
    health.frame(55_600, 53_560, 0);
    expect(reasons).toHaveLength(1);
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
