export const STALL_TIMEOUT_MS = 8_000;

export const AUTO_RECOVERY_RESET_MS = 60_000;

/**
 * A live stream is considered stalled when its media clock has not advanced
 * for the whole timeout while the element is playing in a visible window.
 */
export function hasStreamStalled(
  now: number,
  lastProgressAt: number,
  timeout = STALL_TIMEOUT_MS,
): boolean {
  return now - lastProgressAt >= timeout;
}

/**
 * The guard used to live on the component instance, so remounting a tile (key
 * change, view switch, new video element) reset it and the same room could
 * reload itself two or three times in a row. Remember the timestamp for the
 * whole renderer process instead, keyed by room.
 */
const lastAutoRecoveryAt = new Map<string, number>();
const lastResyncAt = new Map<string, number>();

/** True when this room may recover itself again without hammering the resolver. */
export function canAutoRecover(roomKey: string, now: number): boolean {
  const last = lastAutoRecoveryAt.get(roomKey);
  return last === undefined || now - last >= AUTO_RECOVERY_RESET_MS;
}

export function markAutoRecovered(roomKey: string, now: number): void {
  lastAutoRecoveryAt.set(roomKey, now);
}

// 已恢复播放时的预防性换流不能占用后续断流的恢复机会。
export function canResync(roomKey: string, now: number): boolean {
  const last = lastResyncAt.get(roomKey);
  return (
    canAutoRecover(roomKey, now) && (last === undefined || now - last >= AUTO_RECOVERY_RESET_MS)
  );
}

export function markResynced(roomKey: string, now: number): void {
  lastResyncAt.set(roomKey, now);
}

/** A manual reload re-arms the automatic recovery for that room. */
export function clearAutoRecovered(roomKey: string): void {
  lastAutoRecoveryAt.delete(roomKey);
  lastResyncAt.delete(roomKey);
}
