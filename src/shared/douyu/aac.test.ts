import { describe, expect, it } from 'vitest';
import { isDuplicateAacFill } from './aac';

// 斗鱼 44.1 kHz 单声道 FLV 中与前一帧同 DTS 的完整填充包。
const fill = Uint8Array.from(
  'dee002468acf12c8deeaf22c00000000def644f04474605c60626a6c646a5844f24474605c60646e6e6e6e6e6e6e7270686e6670666a5844eed2c8e8d04474605c6068666e6872727272646a6872686272685844d0cad2ced0e84474605c6068706c6262626262726670726a66685844e8cae4dad2dcc2d8a8f2e0ca447462fbc0'.match(
    /../g,
  )!,
  (pair) => Number.parseInt(pair, 16),
);

describe('斗鱼 FLV 的 AAC 填充包', () => {
  it('只过滤同一时间戳的纯填充包', () => {
    expect(isDuplicateAacFill(fill, 100, 100)).toBe(true);
    expect(isDuplicateAacFill(fill, 100, 77)).toBe(false);
    expect(isDuplicateAacFill(fill, 0, undefined)).toBe(false);
    expect(isDuplicateAacFill(fill, 0, 0)).toBe(true);
    expect(isDuplicateAacFill(new Uint8Array([0xc1, 0xc0]), 0, 0)).toBe(true);
  });

  it('保留静音帧、包含其他元素的包、截断包和结束标记异常的包', () => {
    const silentFrame = new Uint8Array([0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]);
    expect(isDuplicateAacFill(silentFrame, 7, 7)).toBe(false);
    expect(isDuplicateAacFill(new Uint8Array([...fill, ...silentFrame]), 7, 7)).toBe(false);
    for (let length = 0; length < fill.length; length++) {
      expect(isDuplicateAacFill(fill.subarray(0, length), 7, 7)).toBe(false);
    }
    const missingEnd = fill.slice();
    missingEnd[missingEnd.length - 2] = 0;
    expect(isDuplicateAacFill(missingEnd, 7, 7)).toBe(false);
    missingEnd.set(fill);
    missingEnd[missingEnd.length - 1] = 0;
    expect(isDuplicateAacFill(missingEnd, 7, 7)).toBe(false);
  });
});
