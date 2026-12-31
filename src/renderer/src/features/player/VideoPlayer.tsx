import { useQueryClient } from '@tanstack/react-query';
import {
  useSyncExternalStore,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { RoomAudienceSnapshot } from '@shared/contracts/audience';
import type { StreamPlayback, StreamQuality } from '@shared/contracts/stream';
import { Icon } from '../../components/Icon';
import { getWorkspaceShortcut, isEditableTarget, isInteractiveTarget } from '../../lib/keyboard';
import { usePlatformLoginStatus } from '../accounts/usePlatformLogin';
import { DanmakuOverlay } from '../danmaku/DanmakuOverlay';
import { useDanmakuSettings } from '../danmaku/DanmakuSettingsContext';
import { RoomContextMenu } from './RoomContextMenu';
import { LiveDurationBadge } from './LiveDurationBadge';
import { qualityOptionsFor } from './streamQuality';
import {
  STALL_TIMEOUT_MS,
  AUTO_RECOVERY_RESET_MS,
  canAutoRecover,
  canResync,
  clearAutoRecovered,
  markAutoRecovered,
  markResynced,
} from './streamStall';
import { useVideoPlayback } from './useVideoPlayback';
import { ReplayControls } from './ReplayControls';
import { PlaybackDiagnostics } from './PlaybackDiagnosticsPanel';
import { LivePkPanel } from './LivePkPanel';
import { useAutoHideControls } from './useAutoHideControls';
import { roomAudienceKey } from './useRoomAudience';
import { useStreamStall } from './useStreamStall';
import type { StreamResolveOptions } from './useStreamGrid';

const noSubscription = () => () => {};
const inactive = () => false;

interface VideoPlayerProps {
  replayKeys: boolean;
  canReplay: boolean;
  playback: StreamPlayback;
  playbackVisible: boolean;
  suppressDanmaku: boolean;
  resolveError: string | null;
  muted: boolean;
  volume: number;
  quality: StreamQuality;
  preferHls: boolean;
  isReloading: boolean;
  shortcutsEnabled: boolean;
  immersive: boolean;
  canSolo: boolean;
  isSolo: boolean;
  /** 每次用户主动刷新（重解析/重连）自增，用来在刷新后恢复播放。 */
  resumeToken: number;
  onReload: () => void;
  onAutoReload: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onVolumeChange: (volume: number) => void;
  onOptionsChange: (patch: Partial<StreamResolveOptions>) => void;
  onOpenDanmakuSettings: () => void;
  onToggleImmersive: () => void;
  onStop: () => void;
  onReplace: () => void;
}

export function VideoPlayer({
  replayKeys,
  canReplay,
  playback,
  playbackVisible,
  suppressDanmaku,
  resolveError,
  muted,
  volume,
  quality,
  preferHls,
  isReloading,
  shortcutsEnabled,
  immersive,
  canSolo,
  isSolo,
  resumeToken,
  onReload,
  onAutoReload,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onOptionsChange,
  onOpenDanmakuSettings,
  onToggleImmersive,
  onStop,
  onReplace,
}: VideoPlayerProps): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaContainerRef = useRef<HTMLDivElement>(null);
  // 校准随下一次解析成功的播放源一起生效，避免复用一次性直播地址。
  const requestedAdvance = useRef<number | null>(null);
  const playbackState = useVideoPlayback(
    videoRef,
    playback,
    mediaContainerRef,
    muted,
    volume,
    requestedAdvance,
  );
  useEffect(() => {
    if (!isReloading) requestedAdvance.current = null;
  }, [isReloading, resolveError]);
  const { isReady, isPlaying, userPaused, userPausedRef, error, togglePlayback, resumePlayback } =
    playbackState;
  const timeline = playbackState.replay;
  const replaying = useSyncExternalStore(
    timeline?.subscribe ?? noSubscription,
    timeline?.isActive ?? inactive,
  );
  useEffect(() => {
    if (!canReplay && timeline?.isActive()) timeline.goLive();
  }, [canReplay, timeline]);
  const reconnectMessage =
    resolveError ?? playbackState.replacementError ?? (isReady ? error : null);
  const wasReloadingRef = useRef(false);
  const onAutoReloadRef = useRef(onAutoReload);
  onAutoReloadRef.current = onAutoReload;
  const [autoRecovering, setAutoRecovering] = useState(false);
  const [danmakuRevision, setDanmakuRevision] = useState(0);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [livePkOpen, setLivePkOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  // 用户主动刷新时即使当前是暂停，也要重新播放。
  useEffect(() => {
    if (resumeToken === 0) return;
    resumePlayback();
  }, [resumePlayback, resumeToken]);

  const controls = useAutoHideControls();
  const showControls = controls.show;
  const queryClient = useQueryClient();
  const { settings, update } = useDanmakuSettings();
  const stall = useStreamStall(
    videoRef,
    // 切到首页等其它视图时视频是 display:none，媒体时钟不可靠，不能据此自动刷新。
    playbackVisible &&
      !error &&
      !isReloading &&
      !playbackState.recovering &&
      !playbackState.playBlocked,
    userPausedRef,
    playbackVisible,
    playbackState.videoRevision,
    replaying ? null : playbackState.health,
  );
  const { stalled: streamStalled, dismiss: dismissStall } = stall;
  const recoveryKey = `${playback.platform}:${playback.roomId}`;
  const qualityOptions = qualityOptionsFor(playback.platform);
  const qualityLabel = qualityOptions.find((option) => option.value === quality)?.label ?? quality;
  const audience = queryClient.getQueryData<RoomAudienceSnapshot>(
    roomAudienceKey(playback.platform, playback.roomId),
  );
  const playbackStatus = error
    ? '播放异常'
    : userPaused
      ? '已暂停'
      : isReloading || playbackState.recovering
        ? '恢复中'
        : playbackState.playBlocked
          ? '等待播放'
          : !isReady
            ? '连接中'
            : isPlaying
              ? '播放中'
              : '缓冲中';
  const canResume = userPaused || playbackState.playBlocked;
  const bilibiliLogin = usePlatformLoginStatus('bilibili', playback.platform === 'bilibili');
  const needsBilibiliLogin =
    playback.platform === 'bilibili' && bilibiliLogin.data?.loggedIn === false;

  // Refresh the connection without remounting the running danmaku animations.
  useLayoutEffect(() => {
    if (isReloading && !wasReloadingRef.current) {
      setDanmakuRevision((revision) => revision + 1);
    }
    wasReloadingRef.current = isReloading;
  }, [isReloading]);

  useEffect(() => {
    setAutoRecovering(false);
  }, [playback.platform, playback.roomId]);

  const { needsReparse, dismissResync } = playbackState;
  // Run before paint so the manual "stalled" prompt never flashes when an
  // automatic recovery is about to start.
  useLayoutEffect(() => {
    // 短暂缓冲只在恢复时触发一次，避免冷却结束或用户继续播放后执行过期的请求。
    if (needsReparse) dismissResync();
    if (
      (!streamStalled && !error && !needsReparse) ||
      isReloading ||
      playbackState.recovering ||
      replaying ||
      userPausedRef.current
    )
      return;

    // 冷却按房间记录，组件重挂载后也不会立刻再自动刷新一次。
    const now = Date.now();
    if (streamStalled || error) {
      if (!canAutoRecover(recoveryKey, now)) return;
      markAutoRecovered(recoveryKey, now);
    } else {
      if (!canResync(recoveryKey, now)) return;
      markResynced(recoveryKey, now);
    }
    setAutoRecovering(true);
    dismissStall();
    onAutoReloadRef.current();
  }, [
    dismissResync,
    dismissStall,
    error,
    isReloading,
    needsReparse,
    playbackState.recovering,
    recoveryKey,
    replaying,
    streamStalled,
    userPaused,
    userPausedRef,
  ]);

  useEffect(() => {
    if (!isReady || !isPlaying || error || isReloading || playbackState.recovering || streamStalled)
      return undefined;
    const timer = window.setTimeout(() => {
      setAutoRecovering(false);
    }, AUTO_RECOVERY_RESET_MS);
    return () => window.clearTimeout(timer);
  }, [error, isPlaying, isReady, isReloading, playbackState.recovering, streamStalled]);

  const closeContextMenu = useCallback((): void => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    setContextMenu(null);
  }, [immersive, playback]);

  function openContextMenu(event: React.MouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.stopPropagation();
    controls.hide();
    setContextMenu({ x: event.clientX, y: event.clientY });
  }

  useEffect(() => {
    if (!shortcutsEnabled && !replayKeys) return undefined;

    function handleKeyDown(event: KeyboardEvent): void {
      const replayKey =
        event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'End';
      if (replayKey ? !replayKeys : !shortcutsEnabled) return;
      const command = getWorkspaceShortcut(event);
      if (command === 'refresh' || command === 'close-room') {
        event.preventDefault();
        if (
          event.repeat ||
          event.isComposing ||
          isEditableTarget(event.target) ||
          document.querySelector('[role="dialog"]')
        )
          return;
        if (command === 'close-room') onStop();
        else if (!isReloading) onReload();
        return;
      }
      if (
        document.querySelector('[role="dialog"]') ||
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        isEditableTarget(event.target)
      ) {
        return;
      }

      const target = event.target;
      const key = event.key;

      if (key.toLowerCase() === 'k' || key === ' ' || key === 'Spacebar' || key === 'Space') {
        if (key.toLowerCase() !== 'k' && isInteractiveTarget(target)) return;
        event.preventDefault();
        togglePlayback();
        showControls();
        return;
      }

      if (replayKey && timeline && !isInteractiveTarget(target)) {
        event.preventDefault();
        if (key === 'End') timeline.goLive();
        else if (key === 'ArrowLeft' || timeline.isActive())
          timeline.move(key === 'ArrowLeft' ? -10 : 10);
        showControls();
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        if (isInteractiveTarget(target)) return;
        event.preventDefault();
        const next = Math.min(1, Math.max(0, volume + (key === 'ArrowUp' ? 0.05 : -0.05)));
        if (muted && next > 0) onToggleMute();
        onVolumeChange(next);
        showControls();
        return;
      }

      switch (key.toLowerCase()) {
        case 'm':
          event.preventDefault();
          onToggleMute();
          showControls();
          break;
        case 's':
          if (!canSolo) return;
          event.preventDefault();
          onToggleSolo();
          showControls();
          break;
        case 'r':
          if (isReloading) return;
          event.preventDefault();
          onReload();
          showControls();
          break;
        case 'd':
          event.preventDefault();
          update({ visible: !settings.visible });
          showControls();
          break;
        case 'p':
          event.preventDefault();
          update({ paused: !settings.paused });
          showControls();
          break;
        case 'x':
          event.preventDefault();
          onStop();
          break;
      }
    }

    // 当前房间先于 App 的兜底处理保留键；只有激活的一路会注册。
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [
    canSolo,
    replayKeys,
    timeline,
    isReloading,
    muted,
    onReload,
    onStop,
    onToggleMute,
    onToggleSolo,
    onVolumeChange,
    settings.paused,
    settings.visible,
    shortcutsEnabled,
    showControls,
    togglePlayback,
    volume,
    update,
  ]);

  return (
    <>
      {livePkOpen && playback.platform === 'douyu' ? (
        <LivePkPanel
          key={playback.roomId}
          roomId={playback.roomId}
          visible={playbackVisible}
          onClose={() => setLivePkOpen(false)}
        />
      ) : null}
      <div
        className="video-shell"
        onContextMenu={openContextMenu}
        onPointerEnter={controls.show}
        onPointerMove={controls.show}
        onPointerLeave={controls.hide}
        onFocusCapture={controls.reveal}
        onBlurCapture={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          controls.scheduleHide();
        }}
      >
        <div ref={mediaContainerRef} className="video-media" />

        <div
          className={`video-topline${controls.visible ? ' is-visible' : ''}`}
          aria-hidden={!controls.visible}
        >
          <span className="live-pill">
            <i className="live-dot" />
            {replaying ? '回看' : 'LIVE'}
          </span>
          <span className="video-room">ROOM {playback.roomId}</span>
          <LiveDurationBadge platform={playback.platform} roomId={playback.roomId} />
          <span className="video-status">{playbackStatus}</span>
        </div>

        <div
          className={`video-bottom-fade${controls.visible ? ' is-visible' : ''}`}
          aria-hidden="true"
        />

        <DanmakuOverlay
          key={`${playback.platform}:${playback.roomId}`}
          reconnectToken={danmakuRevision + playbackState.reconnects}
          roomId={playback.roomId}
          platform={playback.platform}
          suspended={replaying || suppressDanmaku || !playbackVisible || userPaused}
        />

        {autoRecovering && isReloading && !isReady ? (
          <div className="video-stall is-auto" role="status" aria-live="polite">
            <span className="video-stall-icon" aria-hidden="true">
              <span className="spinner video-stall-spinner" />
            </span>
            <div className="video-stall-copy">
              <strong>检测到画面卡顿</strong>
              <span>正在自动重新加载直播流…</span>
            </div>
          </div>
        ) : null}

        {stall.stalled && !isReloading ? (
          <div className="video-stall" role="alert" aria-live="assertive">
            <span className="video-stall-icon" aria-hidden="true">
              <Icon name="alert" size={18} />
            </span>
            <div className="video-stall-copy">
              <strong>{autoRecovering ? '自动刷新后仍卡顿' : '直播可能卡住了'}</strong>
              <span>
                {autoRecovering
                  ? '已尝试自动重新加载，但画面仍未更新'
                  : `画面已超过 ${STALL_TIMEOUT_MS / 1000} 秒没有更新`}
              </span>
            </div>
            <div className="video-stall-actions">
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setAutoRecovering(false);
                  clearAutoRecovered(recoveryKey);
                  stall.dismiss();
                  onReload();
                }}
                disabled={isReloading}
              >
                重新加载
              </button>
              <button type="button" className="btn ghost" onClick={stall.dismiss}>
                继续等待
              </button>
            </div>
          </div>
        ) : null}

        {!isReady && !error && !userPaused && !playbackState.playBlocked ? (
          <div className="video-loading">
            <span className="spinner" />
            {playbackState.recovering ? '正在恢复直播流…' : '正在连接直播流…'}
          </div>
        ) : null}

        {error && !isReady ? (
          <div className="video-error selectable">
            <Icon name="alert" size={24} />
            <strong>{error}</strong>
            <span>可以尝试重新解析，或切换 HLS 模式。</span>
          </div>
        ) : null}

        {reconnectMessage ? (
          <div className="video-reconnect-notice" role="status">
            <span className="selectable" title={reconnectMessage}>
              {reconnectMessage}
            </span>
            <button
              type="button"
              className="btn ghost"
              onClick={onReload}
              disabled={isReloading || playbackState.preparing}
            >
              重试
            </button>
          </div>
        ) : null}

        {playbackState.playBlocked && !error && !userPaused ? (
          <button type="button" className="video-loading" onClick={togglePlayback}>
            <Icon name="play" size={18} />
            点击继续播放
          </button>
        ) : null}

        {canReplay && timeline && isReady && (
          <ReplayControls
            key={playbackState.videoRevision}
            timeline={timeline}
            playback={playback}
            visible={controls.visible}
            replaying={replaying}
            onShow={showControls}
          />
        )}
        <div
          className={`video-bottomline${controls.visible ? ' is-visible' : ''}`}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="icon-btn video-playback-toggle"
            onClick={togglePlayback}
            aria-label={canResume ? '继续播放' : '暂停播放'}
            aria-keyshortcuts="Space K"
            title={canResume ? '继续播放 (Space / K)' : '暂停播放 (Space / K)'}
          >
            <Icon name={canResume ? 'play' : 'pause'} size={17} />
          </button>
          <div className="video-volume">
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleMute}
              aria-label={muted ? '取消静音' : '静音'}
              aria-keyshortcuts="M"
              title={muted ? '取消静音 (M)' : '静音 (M)'}
            >
              <Icon name={muted ? 'volumeOff' : 'volume'} size={18} />
            </button>
            <input
              className="volume-range"
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(volume * 100)}
              onChange={(event) => onVolumeChange(Number(event.target.value) / 100)}
              aria-label="音量"
              aria-valuetext={`${Math.round(volume * 100)}%`}
              aria-keyshortcuts="ArrowUp ArrowDown"
              title={`音量 ${Math.round(volume * 100)}%（↑ / ↓）`}
            />
            <span className="video-sound">{muted ? '已静音' : `${Math.round(volume * 100)}%`}</span>
          </div>

          {canSolo ? (
            <button
              type="button"
              className={`icon-btn video-solo-button${isSolo ? ' is-active' : ''}`}
              onClick={onToggleSolo}
              aria-label={isSolo ? '取消独听' : '独听当前直播间'}
              aria-keyshortcuts="S"
              aria-pressed={isSolo}
              title={
                isSolo ? '取消独听，恢复其他直播间声音 (S)' : '静音其他直播间，只保留当前声音 (S)'
              }
            >
              <Icon name="headphones" size={17} />
            </button>
          ) : null}

          <span className="video-divider" aria-hidden="true" />

          <button
            type="button"
            className={`icon-btn video-danmaku-button${settings.visible ? '' : ' is-off'}`}
            onClick={() => update({ visible: !settings.visible })}
            aria-label={settings.visible ? '隐藏弹幕' : '显示弹幕'}
            aria-keyshortcuts="D"
            aria-pressed={settings.visible}
            title={settings.visible ? '隐藏弹幕 (D)' : '显示弹幕 (D)'}
          >
            <Icon name={settings.visible ? 'danmaku' : 'danmakuOff'} size={17} />
          </button>
          <button
            type="button"
            className={`icon-btn video-danmaku-button video-pause-button${settings.paused ? ' is-off' : ''}`}
            onClick={() => update({ paused: !settings.paused })}
            aria-label={settings.paused ? '继续弹幕' : '暂停弹幕'}
            aria-keyshortcuts="P"
            aria-pressed={settings.paused}
            title={settings.paused ? '继续弹幕 (P)' : '暂停弹幕 (P)'}
          >
            <Icon name={settings.paused ? 'danmakuResume' : 'danmakuPause'} size={17} />
          </button>

          <div className="video-playback-controls">
            <label className="video-select-wrap">
              <span className="sr-only">画质</span>
              <select
                className="video-select"
                value={quality}
                onChange={(event) =>
                  onOptionsChange({ quality: event.target.value as StreamQuality })
                }
                disabled={isReloading}
                aria-label="画质"
                title={
                  needsBilibiliLogin ? 'B站高画质需要登录，请点右上角登录' : '切换画质并重新解析'
                }
              >
                {qualityOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {needsBilibiliLogin ? (
              <span className="video-login-hint" title="点击右上角登录 B 站">
                登录解锁高画质
              </span>
            ) : null}
            <button
              type="button"
              className={`video-hls${preferHls ? ' is-on' : ''}`}
              onClick={() => onOptionsChange({ preferHls: !preferHls })}
              disabled={isReloading}
              aria-pressed={preferHls}
              title={`优先使用 HLS（当前 ${(playbackState.activePlayback ?? playback).format.toUpperCase()}）`}
            >
              HLS
            </button>
            <button
              type="button"
              className="icon-btn video-settings-button"
              onClick={onOpenDanmakuSettings}
              aria-label="弹幕设置"
              title="弹幕设置"
            >
              <Icon name="settings" size={16} />
            </button>
          </div>
        </div>
      </div>

      <RoomContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        playback={playback}
        qualityLabel={qualityLabel}
        status={playbackStatus}
        canResume={canResume}
        muted={muted}
        danmakuVisible={settings.visible}
        danmakuPaused={settings.paused}
        isReloading={isReloading}
        immersive={immersive}
        canSolo={canSolo}
        isSolo={isSolo}
        audience={audience}
        onClose={closeContextMenu}
        onTogglePlayback={togglePlayback}
        onToggleMute={onToggleMute}
        onToggleSolo={onToggleSolo}
        onToggleDanmaku={() => update({ visible: !settings.visible })}
        onToggleDanmakuPaused={() => update({ paused: !settings.paused })}
        onReload={onReload}
        onToggleImmersive={onToggleImmersive}
        onClosePlayer={onStop}
        onReplace={onReplace}
        onOpenDiagnostics={() => setDiagnosticsOpen(true)}
        onReconnectDanmaku={() => setDanmakuRevision((revision) => revision + 1)}
        onReturnToLive={playbackState.returnToLive}
        onOpenLivePk={() => setLivePkOpen(true)}
      />
      {diagnosticsOpen ? (
        <PlaybackDiagnostics
          videoRef={videoRef}
          health={playbackState.health}
          audioAdvanceMs={playbackState.audioAdvanceMs}
          onAudioAdvance={(ms) => {
            requestedAdvance.current = ms;
            onReload();
          }}
          canCalibrate={
            isReady &&
            !isReloading &&
            !playbackState.recovering &&
            !userPaused &&
            !replaying &&
            !error
          }
          calibrationError={resolveError ?? playbackState.replacementError}
          playback={playbackState.activePlayback ?? playback}
          status={playbackStatus}
          reconnects={playbackState.reconnects}
          reparses={playbackState.reparses}
          lastError={playbackState.lastError}
          onClose={() => setDiagnosticsOpen(false)}
        />
      ) : null}
    </>
  );
}
