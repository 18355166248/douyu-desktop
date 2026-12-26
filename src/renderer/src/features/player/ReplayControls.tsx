import { useEffect, useRef, useState } from 'react';
import type { StreamPlayback } from '@shared/contracts/stream';
import { Icon } from '../../components/Icon';
import { useToast } from '../../lib/toast';
import { type LiveReplay, REPLAY_SECONDS } from './liveReplay';
import { recordClip, downloadClip } from './recordClip';

interface Props {
  timeline: LiveReplay;
  playback: StreamPlayback;
  visible: boolean;
  replaying: boolean;
  onShow: () => void;
}

export function ReplayControls({ timeline, playback, visible, replaying, onShow }: Props) {
  const notify = useToast();
  const stopRef = useRef<(() => void) | null>(null);
  const [started, setStarted] = useState<number | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [dragging, setDragging] = useState<number | null>(null);
  useEffect(() => {
    if (!visible && !replaying && started === null) return;
    const tick = () => setNow(performance.now());
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [visible, replaying, started]);
  useEffect(
    () => () => {
      stopRef.current?.();
    },
    [],
  );
  function toggleRecording() {
    if (stopRef.current) {
      stopRef.current();
      return;
    }
    try {
      stopRef.current = recordClip(timeline.video, playback, (result) => {
        stopRef.current = null;
        setStarted(null);
        if ('error' in result) {
          notify(result.error, 'error');
          return;
        }
        downloadClip(result.blob, result.name);
        notify('已发起片段下载 · ' + result.name, 'success');
      });
      setStarted(performance.now());
    } catch (error) {
      notify(error instanceof Error ? error.message : '暂时无法录制片段', 'error');
    }
  }

  const range = timeline.range();
  const duration = range ? Math.floor(range.edge - range.start) : 0;
  const behind = range ? Math.min(duration, Math.round(range.edge - range.position)) : 0;
  const offset = Math.min(duration, dragging ?? behind);
  const recording = started !== null;
  const elapsed = started === null ? 0 : Math.max(0, Math.floor((now - started) / 1000));
  const expanded = visible || dragging !== null;
  const progress = duration > 0 ? 100 * Math.max(0, 1 - offset / duration) : 0;
  if (!expanded && !recording && !replaying) return null;
  return (
    <div
      className={`replay-controls${expanded ? '' : ' is-collapsed'}`}
      role="group"
      aria-label="直播回看"
    >
      {expanded && (
        <>
          <button
            className="replay-step"
            type="button"
            aria-label="后退 10 秒"
            title="后退 10 秒（←）"
            disabled={duration < 1 || offset >= duration}
            onClick={() => timeline.move(-10)}
          >
            <Icon name="backTen" size={16} />
            10
          </button>
          <span className="replay-start" title="当前连续缓存时长">
            −{duration}s
          </span>
          <input
            type="range"
            className="replay-track"
            aria-label="回看进度"
            aria-valuetext={offset ? `回看 ${offset} 秒前` : '直播'}
            min={-duration}
            max={0}
            disabled={duration < 1}
            step={1}
            value={-offset}
            style={{
              backgroundImage: `linear-gradient(to right,var(--accent) ${progress}%,rgb(255 255 255 / 30%) ${progress}%)`,
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragging(behind);
            }}
            onLostPointerCapture={() => setDragging(null)}
            onPointerCancel={() => setDragging(null)}
            onChange={(event) => {
              const value = -Number(event.currentTarget.value);
              if (dragging !== null) setDragging(value);
              else timeline.seek(value);
            }}
            onPointerUp={(event) => {
              if (event.button !== 0) return;
              timeline.seek(-Number(event.currentTarget.value));
              setDragging(null);
              onShow();
            }}
          />
          <button
            type="button"
            className="replay-step"
            aria-label="前进 10 秒"
            title="前进 10 秒（→）"
            disabled={!replaying}
            onClick={() => timeline.move(10)}
          >
            <Icon name="forwardTen" size={16} />
            10
          </button>
        </>
      )}
      {(expanded || replaying) && (
        <button
          type="button"
          className={`replay-live${replaying ? ' is-behind' : ''}`}
          title="回到最新缓存画面（End）"
          aria-label="回到直播"
          disabled={!replaying && offset === 0}
          onClick={() => timeline.goLive()}
        >
          {replaying || offset > 0 ? (
            `−${offset}s · 回到直播`
          ) : (
            <>
              <i />
              直播
            </>
          )}
        </button>
      )}
      <button
        type="button"
        className={`replay-record${recording ? ' is-recording' : ''}`}
        aria-label={recording ? '停止并保存片段' : '录制片段'}
        aria-pressed={recording}
        title={
          recording
            ? '停止并保存 WebM 片段'
            : `从当前画面录制，最长 ${REPLAY_SECONDS} 秒。暂停或跳转时结束并保存 WebM`
        }
        disabled={!recording && (timeline.video.paused || timeline.video.readyState < 2)}
        onClick={toggleRecording}
      >
        <Icon name={recording ? 'stopClip' : 'clip'} size={15} />
        <span>{recording ? `${elapsed}s 保存` : '录片段'}</span>
      </button>
    </div>
  );
}
