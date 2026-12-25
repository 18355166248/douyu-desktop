import { useState } from 'react';
import type { FollowedRoom } from '@shared/contracts/follow';
import type { RoomHistoryEntry } from '@shared/contracts/history';
import type { SpecialFollowEntry } from '@shared/contracts/specialFollow';
import type { StreamPlatform } from '@shared/contracts/stream';
import { Icon } from '../../components/Icon';
import { platformLabel, streamKey } from '../../lib/streamIdentity';
import { PLATFORM_ICON_URLS } from '../../lib/platformAssets';
import { resolveSpecialRooms, sortFollowedRooms, specialFollowKey } from '../home/homeModel';
import type { StreamGridEntry } from './useStreamGrid';
import { MAX_STREAMS } from './streamGridLayout';

export interface Station {
  platform: StreamPlatform;
  roomId: string;
  name: string;
  title: string;
  cover?: string | undefined;
  isLive?: boolean | undefined;
}

export function stationGroups(
  followed: FollowedRoom[],
  specials: SpecialFollowEntry[],
  history: RoomHistoryEntry[],
) {
  const sorted = sortFollowedRooms(followed);
  const pinned: Station[] = sorted.filter((room) => room.isSpecial);
  const official = new Set(pinned.map(specialFollowKey));
  for (const room of resolveSpecialRooms(specials, followed)) {
    if (!official.has(specialFollowKey(room)))
      pinned.push({ ...room, isLive: room.statusKnown ? room.isLive : undefined });
  }
  const pinnedKeys = new Set(pinned.map(specialFollowKey));
  const groups: [string, Station[]][] = [
    ['特别关注', pinned],
    ['我的关注', sorted.filter((room) => !pinnedKeys.has(specialFollowKey(room)))],
    ['最近观看', history.map((entry) => ({ ...entry, name: entry.anchorName || entry.roomId }))],
  ];
  return groups;
}

function Cover({ room }: { room: Station }) {
  const [failed, setFailed] = useState<string>();
  const src = room.cover && room.cover !== failed ? room.cover : null;
  return (
    <img
      loading="lazy"
      className={src ? '' : 'is-fallback'}
      src={src ?? PLATFORM_ICON_URLS[room.platform]}
      alt=""
      draggable={false}
      onError={() => setFailed(room.cover)}
    />
  );
}

interface Props {
  groups: ReturnType<typeof stationGroups>;
  streams: StreamGridEntry[];
  pending: Station | null;
  busy: boolean;
  refreshing: boolean;
  error: string | null;
  onSelect: (room: Station) => void;
  onReplace: (key: string, room: Station) => void;
  onCancel: () => void;
  onClose: () => void;
  onRefresh: () => void;
  onDrag: (room: Station | null) => void;
}

export function QuickSwitch({
  groups,
  streams,
  pending,
  busy,
  refreshing,
  error,
  onSelect,
  onReplace,
  onCancel,
  onClose,
  onRefresh,
  onDrag,
}: Props) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const visible = groups
    .map(([title, rooms]) => ({
      title,
      rooms: rooms.filter((room) =>
        [room.name, room.title, room.roomId, platformLabel(room.platform)].some((text) =>
          text.toLowerCase().includes(term),
        ),
      ),
    }))
    .filter((group) => group.rooms.length);
  const playing = new Set(streams.map((entry) => streamKey(entry.playback)));
  return (
    <aside className="quick-switch" id="quick-switch" aria-label="快捷换台">
      <header>
        {pending && (
          <button className="icon-btn" onClick={onCancel} aria-label="返回换台列表">
            <Icon name="back" size={16} />
          </button>
        )}
        <strong>{pending ? '选择替换位置' : '快捷换台'}</strong>
        {!pending && (
          <button
            className="icon-btn"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="刷新换台列表"
          >
            <Icon name={refreshing ? 'loading' : 'refresh'} size={15} />
          </button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="关闭换台" title="关闭（Esc）">
          <Icon name="close" size={16} />
        </button>
      </header>
      {pending ? (
        <>
          <p>将「{pending.name}」换入下列画面</p>
          <div className="station-list">
            {streams.map(({ playback }, index) => {
              const room = { ...playback, name: playback.anchorName || playback.roomId };
              return (
                <button
                  className="station-row"
                  key={streamKey(playback)}
                  disabled={busy}
                  onClick={() => onReplace(streamKey(playback), pending)}
                >
                  <Cover room={room} />
                  <span>
                    <strong>
                      {index + 1} · {room.name}
                    </strong>
                    <small>
                      {platformLabel(room.platform)} · {room.roomId}
                    </small>
                  </span>
                  <Icon name="replaceRoom" size={16} />
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <label className="station-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              placeholder="搜索主播、标题或房间号"
              aria-label="搜索换台列表"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <p>
            {streams.length}/{MAX_STREAMS} 路 ·{' '}
            {streams.length === MAX_STREAMS ? '点击选择替换位置' : '点击添加'}，拖到画面可替换
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="station-list">
            {!visible.length && (
              <p>
                {refreshing
                  ? '正在刷新…'
                  : term
                    ? '没有匹配的房间'
                    : '关注和最近观看的房间会显示在这里'}
              </p>
            )}
            {visible.map(({ title, rooms }) => (
              <section key={title}>
                <h3>
                  {title} <small>{rooms.length}</small>
                </h3>
                {rooms.map((room) => {
                  const id = specialFollowKey(room);
                  const watching = playing.has(id);
                  return (
                    <button
                      key={id}
                      className="station-row"
                      title={room.title}
                      draggable={!watching && !busy}
                      disabled={busy}
                      onDragStart={(event) => {
                        event.dataTransfer.setData('application/x-quick-station', id);
                        event.dataTransfer.effectAllowed = 'copy';
                        onDrag(room);
                      }}
                      onDragEnd={() => onDrag(null)}
                      onClick={() => onSelect(room)}
                    >
                      <Cover room={room} />
                      <span>
                        <strong>{room.name}</strong>
                        <small>
                          {room.isLive === true ? (
                            <b>直播中 </b>
                          ) : room.isLive === false ? (
                            '未开播 · '
                          ) : null}
                          {platformLabel(room.platform)} · {room.roomId}
                        </small>
                      </span>
                      {watching ? (
                        <em>观看中</em>
                      ) : (
                        <Icon
                          name={streams.length === MAX_STREAMS ? 'replaceRoom' : 'plus'}
                          size={16}
                        />
                      )}
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
