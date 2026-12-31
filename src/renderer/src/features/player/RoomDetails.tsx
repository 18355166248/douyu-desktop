import { useId, useRef, useState } from 'react';
import type { StreamPlayback } from '@shared/contracts/stream';
import { FloatingPanel } from '../../components/FloatingPanel';
import { Icon } from '../../components/Icon';
import { platformLabel } from '../../lib/streamIdentity';
import { RoomAudience } from './RoomAudience';

export function RoomDetails({ playback }: { playback: StreamPlayback }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  const name = playback.anchorName || playback.roomId;
  const showAudience = playback.platform !== 'douyu';
  const label = showAudience ? '房间信息与观众统计' : '房间信息';
  return (
    <>
      <button
        type="button"
        ref={ref}
        className="icon-btn room-details-toggle"
        title={label}
        aria-label={`${name}的${label}`}
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="info" size={16} />
      </button>
      <FloatingPanel
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={ref}
        panelId={id}
        label={label}
        className="room-details"
      >
        <div className="room-details-heading">
          <strong>{name}</strong>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭房间信息"
            ref={(button) => {
              if (button && document.activeElement === ref.current) button.focus();
            }}
            onClick={() => {
              setOpen(false);
              ref.current?.focus();
            }}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
        <p>{playback.title}</p>
        <div className="room-facts">
          <span>
            {platformLabel(playback.platform)} · 房间 {playback.roomId}
          </span>
          <span>{playback.quality}</span>
          <span>{playback.format.toUpperCase()}</span>
        </div>
        {showAudience && <RoomAudience platform={playback.platform} roomId={playback.roomId} />}
      </FloatingPanel>
    </>
  );
}
