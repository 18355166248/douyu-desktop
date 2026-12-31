import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { StreamPlayback } from '@shared/contracts/stream';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { useDismissableLayer } from '../../lib/useDismissableLayer';
import { bufferedAhead } from './playbackDiagnostics';
import type { PlaybackHealth } from './playbackHealth';

export function PlaybackDiagnostics({
  videoRef,
  health,
  audioAdvanceMs,
  onAudioAdvance,
  canCalibrate,
  calibrationError,
  playback,
  status,
  reconnects,
  reparses,
  lastError,
  onClose,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  health: PlaybackHealth | null;
  audioAdvanceMs: number;
  onAudioAdvance: (ms: number) => void;
  canCalibrate: boolean;
  calibrationError: string | null;
  playback: StreamPlayback;
  status: string;
  reconnects: number;
  reparses: number;
  lastError: string | null;
  onClose: () => void;
}): React.JSX.Element {
  const panelRef = useDialogFocus();
  const [advance, setAdvance] = useState(audioAdvanceMs);
  useEffect(() => {
    setAdvance(audioAdvanceMs);
  }, [audioAdvanceMs]);
  const [sample, setSample] = useState({
    buffer: 0,
    width: 0,
    height: 0,
    frames: 0,
    dropped: 0,
    lag: null as number | null,
    gap: null as number | null,
    adjusted: 0,
    filteredAac: 0,
    droppedAac: 0,
    waits: 0,
    seeks: 0,
  });
  useDismissableLayer({ open: true, modal: true, layerRef: panelRef, onClose });
  useEffect(() => {
    const sampleVideo = (): void => {
      const video = videoRef.current;
      if (!video) return;
      const quality = video.getVideoPlaybackQuality();
      setSample({
        buffer: bufferedAhead(video),
        width: video.videoWidth,
        height: video.videoHeight,
        frames: quality.totalVideoFrames,
        dropped: quality.droppedVideoFrames,
        lag: video.paused ? null : (health?.frameLagMs ?? null),
        gap: health?.audio.lastGapMs ?? null,
        adjusted: health?.audio.adjustedMs ?? 0,
        filteredAac: health?.audio.filteredAacPackets ?? 0,
        droppedAac: health?.audio.droppedAacFrames ?? 0,
        waits: health?.waits ?? 0,
        seeks: health?.seeks ?? 0,
      });
    };
    sampleVideo();
    const timer = window.setInterval(sampleVideo, 1_000);
    return () => window.clearInterval(timer);
  }, [videoRef, playback, health]);

  return createPortal(
    <div className="viewing-backdrop">
      <section
        ref={panelRef}
        className="viewing-panel playback-diagnostics"
        role="dialog"
        aria-modal="true"
        aria-label="播放诊断"
      >
        <header>
          <h2>播放诊断</h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            关闭
          </button>
        </header>
        <p>
          房间 {playback.roomId} · {playback.anchorName || playback.title || '直播间'}
        </p>
        <section className="audio-calibration" aria-label="音画校准">
          <div className="audio-calibration-row">
            <label>
              声音提前
              <select
                value={advance}
                disabled={!canCalibrate}
                onChange={(event) => setAdvance(Number(event.currentTarget.value))}
              >
                {Array.from({ length: 21 }, (_, index) => index * 50).map((ms) => (
                  <option key={ms} value={ms}>
                    {ms} ms
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={!canCalibrate || advance === audioAdvanceMs}
              onClick={() => onAudioAdvance(advance)}
            >
              应用
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={!canCalibrate || !audioAdvanceMs}
              onClick={() => onAudioAdvance(0)}
            >
              恢复默认
            </button>
          </div>
          <small role="status">
            {calibrationError ? (
              calibrationError
            ) : (
              <>
                {audioAdvanceMs ? '当前声音提前 ' + audioAdvanceMs + ' ms。' : '当前未调整。'}
                卡顿后仍不同步，可关闭面板后按 R 刷新。仅在声音持续落后时手动校准，本次播放有效。
              </>
            )}
          </small>
        </section>
        <dl className="playback-diagnostics-grid selectable">
          <div>
            <dt>当前状态</dt>
            <dd>{status}</dd>
          </div>
          <div>
            <dt>播放协议</dt>
            <dd>{playback.format.toUpperCase()}</dd>
          </div>
          <div>
            <dt>实际画质</dt>
            <dd>{playback.quality}</dd>
          </div>
          <div>
            <dt>画面尺寸</dt>
            <dd>
              {sample.width && sample.height ? `${sample.width} × ${sample.height}` : '等待画面'}
            </dd>
          </div>
          <div>
            <dt>可播放缓冲</dt>
            <dd>{sample.buffer.toFixed(1)} 秒</dd>
          </div>
          <div>
            <dt>内部重连</dt>
            <dd>{reconnects} 次</dd>
          </div>
          <div>
            <dt>画面相对播放时钟的滞后</dt>
            <dd>{sample.lag === null ? '等待采样' : sample.lag + ' ms'}</dd>
          </div>
          <div>
            <dt>视频丢帧数 / 总帧数</dt>
            <dd>
              {sample.dropped} / {sample.frames}（
              {sample.frames ? ((100 * sample.dropped) / sample.frames).toFixed(2) : '0'}%）
            </dd>
          </div>
          <div>
            <dt>缓冲 / 跳转次数</dt>
            <dd>
              {sample.waits} / {sample.seeks}
            </dd>
          </div>
          <div>
            <dt>FLV 时间戳修正 / 近 90 秒净补帧</dt>
            <dd>
              {sample.gap === null ? '未记录' : sample.gap + ' ms / ' + sample.adjusted + ' ms'}
            </dd>
          </div>
          {playback.platform === 'douyu' && playback.format === 'flv' && (
            <>
              <div>
                <dt>已过滤 AAC 填充包</dt>
                <dd>{sample.filteredAac} 个</dd>
              </div>
              <div>
                <dt>重封装丢弃的 AAC 帧</dt>
                <dd>{sample.droppedAac} 帧</dd>
              </div>
            </>
          )}
          <div>
            <dt>播放源更新</dt>
            <dd>{reparses} 次</dd>
          </div>
          <div>
            <dt>最近播放异常</dt>
            <dd>{lastError || '暂无'}</dd>
          </div>
        </dl>
        <p>
          画面滞后反映画面与播放时钟的差值。AAC
          统计按当前连接累计，填充包不含声音采样。重连与播放源更新按本次打开房间累计。
        </p>
      </section>
    </div>,
    document.body,
  );
}
