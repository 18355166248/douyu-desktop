import type { StreamPlayback } from '@shared/contracts/stream';
import { REPLAY_SECONDS } from './liveReplay';

type CaptureVideo = HTMLVideoElement & { captureStream?: () => MediaStream };
type ClipResult = { blob: Blob; name: string } | { error: string };

export function recordClip(
  video: CaptureVideo,
  room: Pick<StreamPlayback, 'platform' | 'roomId'>,
  finished: (result: ClipResult) => void,
): () => void {
  if (!video.captureStream || typeof MediaRecorder === 'undefined')
    throw new Error('当前环境不支持录制片段');
  if (video.paused || video.seeking || video.readyState < 2)
    throw new Error('请在画面开始播放后录制');
  const stream = video.captureStream();
  const release = () => stream.getTracks().forEach((track) => track.stop());
  const chunks: Blob[] = [];
  const time = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
  const name = `${room.platform}-${room.roomId}-${time}.webm`;
  let recorder: MediaRecorder;
  let failed = false;
  try {
    if (!stream.getVideoTracks().length) throw new Error('无法获取视频轨道');
    recorder = new MediaRecorder(stream, {
      mimeType: 'video/webm;codecs=vp8,opus',
      videoBitsPerSecond: 5_000_000,
      audioBitsPerSecond: 128_000,
    });
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => {
      failed = true;
    };
    recorder.start(1000);
  } catch (reason) {
    release();
    throw reason;
  }
  function stop(): void {
    if (recorder.state !== 'inactive') recorder.stop();
  }
  const timeout = window.setTimeout(stop, REPLAY_SECONDS * 1000);
  const stopEvents = ['pause', 'seeking', 'emptied', 'ended'];
  for (const event of stopEvents) video.addEventListener(event, stop);
  recorder.onstop = () => {
    window.clearTimeout(timeout);
    for (const event of stopEvents) video.removeEventListener(event, stop);
    release();
    if (failed || !chunks.length) finished({ error: '录制失败，请确认画面正常播放后重试' });
    else finished({ blob: new Blob(chunks, { type: 'video/webm' }), name });
  };
  return stop;
}

export function downloadClip(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
