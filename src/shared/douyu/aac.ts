// 此函数会随解封装器一起序列化到 Worker，不能引用外部变量。
export function isDuplicateAacFill(
  data: Uint8Array,
  dts: number,
  previousDts: number | undefined,
): boolean {
  if (dts !== previousDts || data.length < 2) return false;
  const first = data[0]!;
  // raw_data_block 只含一个 ID_FIL 和 ID_END。包含声道元素的包必须原样保留。
  if (first >>> 5 !== 6) return false;
  const count = (first >>> 1) & 15;
  const extended = count === 15;
  const bytes = extended ? 14 + ((first & 1) << 7) + (data[1]! >>> 1) : count;
  if (data.length !== bytes + (extended ? 3 : 2)) return false;
  // 结束标记跨越最后两个字节，剩余 6 位为字节对齐填充。
  return (data[data.length - 2]! & 1) === 1 && data[data.length - 1] === 0xc0;
}
