import { primaryKey, primaryAria } from '../../lib/keyboard';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { StreamPlayback, StreamQuality } from '@shared/contracts/stream';
import { Icon } from '../../components/Icon';
import { platformLabel, streamKey } from '../../lib/streamIdentity';
import { ClearBackpackButton } from './ClearBackpackButton';
import { RoomAudience } from './RoomAudience';
import { RoomDetails } from './RoomDetails';
import { roomAudienceKey } from './useRoomAudience';
import { roomLiveStatusKey } from './useRoomLiveStatus';
import type { StreamResolveOptions } from './useStreamGrid';
import { VideoPlayer } from './VideoPlayer';

interface PlayerTileProps {
  playback: StreamPlayback;
  workspaceKeys: boolean;
  canReplay: boolean;
  concealed: boolean;
  zoomed: boolean;
  suppressDanmaku: boolean;
  onZoom: () => void;
  onPreview: (active: boolean) => void;
  onStationDrop: (id: string) => void;
  playbackVisible?: boolean;
  isReloading: boolean;
  compact?: boolean;
  error?: string | null;
  immersive?: boolean;
  isMain?: boolean;
  canSolo?: boolean;
  isSolo?: boolean;
  gridSlot?: string;
  shortcutsEnabled?: boolean;
  onActivate?: () => void;
  muted: boolean;
  volume: number;
  quality: StreamQuality;
  preferHls: boolean;
  onReload: () => void;
  onOptionsChange: (patch: Partial<StreamResolveOptions>) => void;
  onStop: () => void;
  onSetMain?: () => void;
  onToggleMute: () => void;
  onToggleSolo: () => void;
  onVolumeChange: (volume: number) => void;
  onOpenDanmakuSettings: () => void;
  onToggleImmersive: () => void;
  onDropRoom?: (key: string) => void;
  onMoveBefore?: (() => void) | undefined;
  onMoveAfter?: (() => void) | undefined;
  onReplace: () => void;
}

export function PlayerTile({
  playback,
  workspaceKeys,
  canReplay,
  concealed,
  zoomed,
  suppressDanmaku,
  onZoom,
  onPreview,
  onStationDrop,
  playbackVisible = true,
  isReloading,
  compact = false,
  error = null,
  immersive = false,
  isMain = false,
  canSolo = false,
  isSolo = false,
  gridSlot,
  shortcutsEnabled = false,
  onActivate,
  muted,
  volume,
  quality,
  preferHls,
  onReload,
  onOptionsChange,
  onStop,
  onSetMain,
  onToggleMute,
  onToggleSolo,
  onVolumeChange,
  onOpenDanmakuSettings,
  onToggleImmersive,
  onDropRoom,
  onMoveBefore,
  onMoveAfter,
  onReplace,
}: PlayerTileProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const anchorName = playback.anchorName?.trim() || `${platformLabel(playback.platform)}主播`;
  const [resumeToken, setResumeToken] = useState(0);
  const silent = muted || volume === 0;
  const soundLabel = isSolo ? (silent ? '独听 · 静音' : '独听') : silent ? '静音' : '有声';
  const soundAction = canSolo ? (isSolo ? '取消独听' : '独听此路') : muted ? '取消静音' : '静音';
  const soundIcon = isSolo ? 'headphones' : silent ? 'volumeOff' : 'volume';
  const roomVisible = playbackVisible && !concealed;
  const audience = roomVisible && playback.platform === 'douyu' && (
    <RoomAudience platform={playback.platform} roomId={playback.roomId} />
  );

  function reloadPlaybackAndAudience(): void {
    // 刷新前先解开暂停：手动刷新意味着“重新连上并继续看”。
    setResumeToken((token) => token + 1);
    onReload();
    void queryClient.invalidateQueries({
      queryKey: roomAudienceKey(playback.platform, playback.roomId),
    });
    void queryClient.invalidateQueries({
      queryKey: roomLiveStatusKey(playback.platform, playback.roomId),
    });
  }

  return (
    <section
      className={`player-card${compact ? ' is-compact' : ''}${isMain ? ' is-main' : ''}${
        gridSlot ? ` focus-slot-${gridSlot}` : ''
      }`}
      data-room={streamKey(playback)}
      data-keyboard-active={compact && shortcutsEnabled}
      aria-label={`${anchorName}，${soundLabel}${compact && shortcutsEnabled ? '，当前操作' : ''}`}
      hidden={concealed}
      onPointerEnter={(event) => {
        onActivate?.();
        if (event.pointerType === 'mouse') onPreview(true);
      }}
      onPointerLeave={() => onPreview(false)}
      onDoubleClick={(event) => {
        if (
          event.button === 0 &&
          event.target instanceof Element &&
          (event.target.matches('.video-shell') || event.target.closest('.video-media'))
        )
          onZoom();
      }}
      onFocusCapture={onActivate}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-quick-station')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          event.currentTarget.classList.add('is-replace-target');
          return;
        }
        if (event.dataTransfer.types.includes('application/x-douyu-room')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }
      }}
      onDragLeave={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          event.currentTarget.classList.remove('is-replace-target');
      }}
      onDrop={(event) => {
        event.currentTarget.classList.remove('is-replace-target');
        const station = event.dataTransfer.getData('application/x-quick-station');
        if (station) {
          event.preventDefault();
          onStationDrop(station);
          return;
        }
        const from = event.dataTransfer.getData('application/x-douyu-room');
        if (from) {
          event.preventDefault();
          onDropRoom?.(from);
        }
      }}
    >
      <header className="player-head">
        <div className="player-title">
          <span className="live-dot" aria-hidden="true" />
          <h2 title={`${anchorName} · ${platformLabel(playback.platform)} ${playback.roomId}`}>
            {anchorName}
          </h2>
          {!compact && <p title={playback.title}>{playback.title || `房间 ${playback.roomId}`}</p>}
        </div>

        {!immersive && audience}

        <button
          className="room-sound"
          type="button"
          data-solo={isSolo}
          data-muted={silent}
          aria-label={`${anchorName}，${soundLabel}，${soundAction}`}
          aria-pressed={canSolo ? isSolo : muted}
          title={`${soundAction}（${canSolo ? 'S' : 'M'}）`}
          onClick={canSolo ? onToggleSolo : onToggleMute}
        >
          <Icon name={soundIcon} size={15} />
          <span>{soundLabel}</span>
        </button>

        <div className="player-actions">
          {zoomed && (
            <button
              className="icon-btn"
              onClick={onZoom}
              title="还原多屏（Esc）"
              aria-label="还原多屏"
            >
              <Icon name="exitImmersive" size={17} />
            </button>
          )}
          {compact ? (
            <button
              type="button"
              className="icon-btn room-drag-handle"
              draggable
              aria-label={`调整${anchorName}位置，方向键前后移动`}
              title="拖动调整位置，聚焦后按方向键移动"
              onDragStart={(event) => {
                event.dataTransfer.setData(
                  'application/x-douyu-room',
                  `${playback.platform}:${playback.roomId}`,
                );
                event.dataTransfer.effectAllowed = 'move';
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  event.stopPropagation();
                  onMoveBefore?.();
                } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  event.stopPropagation();
                  onMoveAfter?.();
                }
              }}
            >
              <Icon name="grip" size={15} />
            </button>
          ) : null}
          {!immersive && roomVisible && <RoomDetails playback={playback} />}
          {isMain ? <span className="player-main-badge">主画面</span> : null}
          {playback.platform === 'douyu' ? (
            <ClearBackpackButton
              key={playback.roomId}
              roomId={playback.roomId}
              anchorName={playback.anchorName ?? undefined}
              compact={compact}
            />
          ) : null}
          {onSetMain ? (
            <button
              type="button"
              className="icon-btn main-room-button"
              onClick={onSetMain}
              aria-label={`将${anchorName}设为主画面`}
              title="设为主画面"
            >
              <Icon name="mainView" size={compact ? 15 : 17} />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn"
            onClick={reloadPlaybackAndAudience}
            disabled={isReloading}
            aria-label="重新解析并刷新房间统计"
            aria-keyshortcuts={`R ${primaryAria}+R F5`}
            title={
              isReloading
                ? '正在重新解析并刷新统计'
                : `重新解析播放并刷新房间统计（R / ${primaryKey}+R / F5）`
            }
          >
            <Icon name="refresh" size={compact ? 15 : 17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onStop}
            aria-label="关闭播放"
            aria-keyshortcuts={`X ${primaryAria}+W`}
            title={`关闭播放（X / ${primaryKey}+W）`}
          >
            <Icon name="close" size={compact ? 15 : 17} />
          </button>
        </div>
      </header>

      {immersive && (
        <div className="immersive-info">
          {canSolo && (
            <div className="immersive-sound" data-solo={isSolo} data-muted={silent}>
              <Icon name={soundIcon} size={14} />
              <span>{soundLabel}</span>
            </div>
          )}
          {audience}
          <div className="immersive-anchor" title={`${anchorName} · 房间 ${playback.roomId}`}>
            <strong>{anchorName}</strong>
            <span>房间 {playback.roomId}</span>
          </div>
        </div>
      )}

      <VideoPlayer
        replayKeys={workspaceKeys && canReplay}
        canReplay={canReplay}
        suppressDanmaku={suppressDanmaku}
        playback={playback}
        playbackVisible={playbackVisible}
        resolveError={error ?? null}
        muted={muted}
        volume={volume}
        quality={quality}
        preferHls={preferHls}
        isReloading={isReloading}
        resumeToken={resumeToken}
        shortcutsEnabled={shortcutsEnabled}
        immersive={immersive}
        canSolo={canSolo}
        isSolo={isSolo}
        onReload={reloadPlaybackAndAudience}
        onAutoReload={onReload}
        onToggleMute={onToggleMute}
        onToggleSolo={onToggleSolo}
        onVolumeChange={onVolumeChange}
        onOptionsChange={onOptionsChange}
        onOpenDanmakuSettings={onOpenDanmakuSettings}
        onToggleImmersive={onToggleImmersive}
        onStop={onStop}
        onReplace={onReplace}
      />
    </section>
  );
}
