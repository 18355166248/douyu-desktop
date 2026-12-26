import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { hasStreamStalled } from './streamStall';
import type { PlaybackHealth } from './playbackHealth';

const CHECK_INTERVAL_MS = 1_000;
const PROGRESS_EPSILON_SECONDS = 0.05;

export interface StreamStallState {
  stalled: boolean;
  dismiss: () => void;
}

export function useStreamStall(
  videoRef: RefObject<HTMLVideoElement | null>,
  enabled: boolean,
  userPausedRef?: RefObject<boolean>,
  observeFrames = true,
  videoRevision = 0,
  health: PlaybackHealth | null = null,
): StreamStallState {
  const [stalled, setStalled] = useState(false);
  const lastProgressAtRef = useRef(0);
  const lastTimeRef = useRef(0);
  const lastFrameAtRef = useRef(0);

  const dismiss = useCallback((): void => {
    lastProgressAtRef.current = performance.now();
    lastFrameAtRef.current = lastProgressAtRef.current;
    setStalled(false);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !enabled) {
      setStalled(false);
      return undefined;
    }

    lastProgressAtRef.current = performance.now();
    lastTimeRef.current = video.currentTime;
    setStalled(false);

    // currentTime 可能随音轨继续前进；以实际提交的视频帧检测“有声无画”。
    lastFrameAtRef.current = performance.now();
    let frameHandle: number | undefined;
    const supportsFrames = observeFrames && typeof video.requestVideoFrameCallback === 'function';
    const onFrame: VideoFrameRequestCallback = (_, metadata) => {
      const now = performance.now();
      lastFrameAtRef.current = now;
      if (
        health &&
        metadata &&
        !video.paused &&
        !userPausedRef?.current &&
        !video.seeking &&
        video.readyState >= 3 &&
        document.visibilityState === 'visible'
      ) {
        // 扣除渲染主线程延迟，避免把回调排队时间计入画面偏移。
        const elapsed = Math.max(0, now - metadata.expectedDisplayTime);
        const lagMs =
          (video.currentTime - metadata.mediaTime) * 1000 - elapsed * video.playbackRate;
        health.frame(now, metadata.mediaTime * 1000, Math.round(lagMs));
      }
      frameHandle = video.requestVideoFrameCallback(onFrame);
    };
    if (supportsFrames) frameHandle = video.requestVideoFrameCallback(onFrame);

    // 后台的定时器可能完全不执行，不能依赖 check() 在不可见期间重置时钟。
    const resetObservation = (event: Event): void => {
      if (event.type === 'play') health?.resume(performance.now());
      else health?.reset();
      lastTimeRef.current = video.currentTime;
      dismiss();
    };
    const interrupt = (event: Event): void => {
      if (
        video.paused ||
        userPausedRef?.current ||
        document.visibilityState !== 'visible' ||
        video.currentTime <= 0 ||
        (video.seeking && event.type === 'waiting')
      )
        return;
      health?.interrupt(performance.now(), event.type === 'seeking');
    };
    const playing = (): void => {
      if (
        !video.paused &&
        !userPausedRef?.current &&
        !video.seeking &&
        document.visibilityState === 'visible'
      )
        health?.playing(performance.now());
    };
    // 回看期间仍在下载直播数据，回到直播时再检查新缓冲中的音频修正。
    health?.resume(performance.now());
    video.addEventListener('waiting', interrupt);
    video.addEventListener('playing', playing);
    video.addEventListener('seeking', interrupt);
    document.addEventListener('visibilitychange', resetObservation);
    video.addEventListener('play', resetObservation);
    video.addEventListener('emptied', resetObservation);

    const check = (): void => {
      const now = performance.now();
      const inactive =
        (userPausedRef ? userPausedRef.current : video.paused) ||
        document.visibilityState === 'hidden';

      if (inactive) {
        lastFrameAtRef.current = now;
        lastProgressAtRef.current = now;
        lastTimeRef.current = video.currentTime;
        setStalled(false);
        return;
      }

      // 首帧需要更多连接时间，但不能因 paused/未加载元数据而永远跳过恢复。
      const timeout = video.readyState === 0 ? 20_000 : undefined;
      if (supportsFrames && hasStreamStalled(now, lastFrameAtRef.current, timeout)) {
        setStalled(true);
        return;
      }

      if (Math.abs(video.currentTime - lastTimeRef.current) >= PROGRESS_EPSILON_SECONDS) {
        lastTimeRef.current = video.currentTime;
        lastProgressAtRef.current = now;
        setStalled(false);
        return;
      }

      if (hasStreamStalled(now, lastProgressAtRef.current, timeout)) setStalled(true);
    };

    const timer = window.setInterval(check, CHECK_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      video.removeEventListener('waiting', interrupt);
      video.removeEventListener('playing', playing);
      video.removeEventListener('seeking', interrupt);
      health?.reset();
      document.removeEventListener('visibilitychange', resetObservation);
      video.removeEventListener('play', resetObservation);
      video.removeEventListener('emptied', resetObservation);
      if (frameHandle !== undefined) video.cancelVideoFrameCallback(frameHandle);
    };
  }, [dismiss, enabled, observeFrames, videoRef, userPausedRef, videoRevision, health]);

  return { stalled, dismiss };
}
