import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomSearchItem } from '@shared/contracts/search';
import type { StreamPlatform } from '@shared/contracts/stream';
import { Icon } from './components/Icon';
import { PlatformPicker } from './components/PlatformPicker';
import { TitleBar } from './components/TitleBar';
import { AccountBar } from './features/accounts/AccountBar';
import { useAccounts } from './features/accounts/useAccounts';
import { DanmakuSettingsPanel } from './features/danmaku/DanmakuSettingsPanel';
import { RoomHistoryPanel } from './features/history/RoomHistoryPanel';
import { useRoomHistory } from './features/history/useRoomHistory';
import type { RoomHistoryEntry } from './features/history/roomHistory';
import { HomePage } from './features/home/HomePage';
import { RoomSearchPanel } from './features/home/RoomSearchPanel';
import { MAX_SEARCH_ROWS, stepSearchHighlight } from './features/home/homeSearch';
import { useFollowedRooms } from './features/home/useFollowedRooms';
import { useRoomSearch } from './features/home/useRoomSearch';
import { useSpecialFollows } from './features/home/useSpecialFollows';
import { QuickSwitch, stationGroups, type Station } from './features/player/QuickSwitch';
import { useMainPlayback, useMainPreferences } from './features/player/useMainPlayback';
import { EmptyStage } from './features/player/EmptyStage';
import { StreamGrid } from './features/player/StreamGrid';
import {
  MAX_STREAMS,
  canAddStream,
  loadStreamLayoutMode,
  saveStreamLayoutMode,
} from './features/player/streamGridLayout';
import type { StreamLayoutMode } from './features/player/streamGridLayout';
import { ADD_CANCELLED, useStreamGrid } from './features/player/useStreamGrid';
import { parseRoomInput } from './features/player/roomInput';
import {
  clearLastViewing,
  loadLastViewing,
  readStored,
  saveLastViewing,
  writeStored,
} from './features/player/viewingStorage';
import type { ViewingScene } from './features/player/viewingStorage';
import { ViewingScenesPanel } from './features/player/ViewingScenesPanel';
import { newRoomOptions, preferredQuality } from './features/player/playbackPreferences';
import { ReplaceRoomPanel } from './features/player/ReplaceRoomPanel';
import type { StreamResolveOptions } from './features/player/useStreamGrid';
import {
  getWorkspaceShortcut,
  isEditableTarget,
  isInteractiveTarget,
  primaryKey,
  primaryAria,
} from './lib/keyboard';
import { SettingsPanel } from './features/settings/SettingsPanel';
import type { SettingsSection } from './features/settings/SettingsPanel';
import { platformLabel, roomKey, streamKey } from './lib/streamIdentity';
import { useDismissableLayer } from './lib/useDismissableLayer';
import { AutoSignRunner } from './features/tasks/AutoSignRunner';
import { TaskButton } from './features/tasks/TaskButton';
import { TaskPanel } from './features/tasks/TaskPanel';
import { YubaPage } from './features/yuba/YubaPage';
import { useToast } from './lib/toast';

function roomPlaceholder(platform: StreamPlatform): string {
  if (platform === 'bilibili') return 'B站房间号，如 6';
  if (platform === 'huya') return '虎牙房间号，如 11342412';
  return '房间号，如 9999';
}

const IMMERSIVE_EXIT_HIDE_MS = 4000;
const isSecondaryWindow = new URLSearchParams(window.location.search).get('role') === 'secondary';
type WorkspaceView = 'home' | 'live' | 'yuba' | 'yuba-split';

function isYubaView(view: WorkspaceView): boolean {
  return view === 'yuba' || view === 'yuba-split';
}

function showLiveWorkspace(view: WorkspaceView): WorkspaceView {
  return view === 'yuba-split' ? view : 'live';
}

export function App(): React.JSX.Element {
  const notify = useToast();
  const { activeAccount, query: accountsQuery, login } = useAccounts();
  const refetchAccounts = accountsQuery.refetch;
  useEffect(
    () =>
      window.api.accounts.onChange(() => {
        void refetchAccounts();
      }),
    [refetchAccounts],
  );
  const grid = useStreamGrid();
  const {
    streams,
    isAdding,
    reloadingKeys,
    mutedRooms,
    volumes,
    soloKey,
    addStream,
    reloadStream,
    setStreamOptions,
    removeStream,
    clearStreams,
    toggleSolo,
    moveStream,
    replaceStream,
  } = grid;
  const latestStreams = useRef(streams);
  latestStreams.current = streams;

  // 自动抢红包只关心当前打开着的斗鱼直播间，变化时上报给主进程。
  useEffect(() => {
    const roomIds = streams
      .filter((entry) => entry.playback.platform === 'douyu')
      .map((entry) => entry.playback.roomId);
    void window.api.claims.setRooms(roomIds).catch(() => undefined);
  }, [streams]);
  const [platform, setPlatform] = useState<StreamPlatform>('douyu');
  const [roomId, setRoomId] = useState('9999');
  const [activeView, setActiveView] = useState<WorkspaceView>('home');
  const [yubaOpened, setYubaOpened] = useState(false);
  const [splitShortcutPane, setSplitShortcutPane] = useState<'yuba' | 'live'>('yuba');
  const [layoutMode, setLayoutMode] = useState<StreamLayoutMode>(() => loadStreamLayoutMode());
  const mainPreferences = useMainPreferences();
  const [drawer, setDrawer] = useState(false);
  const [pending, setPending] = useState<Station | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [located, setLocated] = useState<{ key: string } | null>(null);
  const dragged = useRef<Station | null>(null);
  const zoomKey =
    mainPreferences.preferences.zoom &&
    streams.length > 1 &&
    streams.some((entry) => streamKey(entry.playback) === zoom)
      ? zoom
      : null;
  const [mainStreamKey, setMainStreamKey] = useState<string | null>(null);
  const [danmakuKeywordsDirty, setDanmakuKeywordsDirty] = useState(false);
  const [isDanmakuSettingsOpen, setDanmakuSettingsOpen] = useState(false);
  const [isHistoryOpen, setHistoryOpen] = useState(false);
  const [isTaskOpen, setTaskOpen] = useState(false);
  const [isHomeRefreshing, setHomeRefreshing] = useState(false);
  const [isImmersive, setImmersive] = useState(false);
  const [isImmersiveExitVisible, setImmersiveExitVisible] = useState(false);
  const yubaVisible = isYubaView(activeView) && !isImmersive;
  const yubaSplit = activeView === 'yuba-split' && yubaVisible;
  const liveVisible = activeView === 'live' || activeView === 'yuba-split';
  const closeYuba = useCallback(() => {
    const nextView = streams.length > 0 ? 'live' : 'home';
    setYubaOpened(false);
    setActiveView(nextView);
    window.requestAnimationFrame(() => document.getElementById(`${nextView}-tab`)?.focus());
  }, [streams.length]);
  useEffect(() => {
    if (!liveVisible) {
      setDrawer(false);
      setPending(null);
    }
    if (!liveVisible || !zoomKey) setZoom(null);
  }, [liveVisible, zoomKey]);

  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [scenesOpen, setScenesOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [applyingQuality, setApplyingQuality] = useState(false);
  const [replaceKey, setReplaceKey] = useState<string | null>(null);
  const [lastViewing, setLastViewing] = useState(loadLastViewing);
  const [autoRestore, setAutoRestore] = useState(
    () => readStored('douyu-desktop.auto-restore.v1') === true,
  );
  const restoreToken = useRef(0);
  const attemptedRestore = useRef(false);
  const roomInputRef = useRef<HTMLInputElement>(null);
  const roomSearchPanelRef = useRef<HTMLDivElement>(null);
  const [roomSearchOpen, setRoomSearchOpen] = useState(false);
  const [roomSearchHighlight, setRoomSearchHighlight] = useState(-1);
  // 中文输入法拼写期间不要拿拼音去请求搜索，等选词结束后再搜。
  const [roomSearchComposing, setRoomSearchComposing] = useState(false);
  const danmakuSettingsRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const homeRefreshRef = useRef(false);
  const immersiveExitTimerRef = useRef<number | null>(null);
  const {
    entries: roomHistory,
    reload: reloadHistory,
    recordVisit,
    removeHistory,
    clearHistory,
  } = useRoomHistory();
  const followed = useFollowedRooms(activeAccount?.id ?? null, activeAccount?.status === 'active');
  const special = useSpecialFollows();
  const reloadFollowed = followed.reload;
  const reloadSpecial = special.reload;
  const homeUpdatedAt = useRef(0);
  homeUpdatedAt.current = followed.updatedAt;
  useEffect(() => {
    if (
      (activeView === 'home' || drawer) &&
      homeUpdatedAt.current > 0 &&
      Date.now() - homeUpdatedAt.current > 60_000
    )
      void reloadFollowed();
  }, [activeView, drawer, reloadFollowed]);
  const refreshHome = useCallback(async (): Promise<void> => {
    if (homeRefreshRef.current) return;
    homeRefreshRef.current = true;
    setHomeRefreshing(true);
    try {
      await Promise.all([reloadFollowed(), reloadSpecial(), reloadHistory()]);
    } catch (reason) {
      console.warn('[home] 刷新首页失败', reason);
    } finally {
      homeRefreshRef.current = false;
      setHomeRefreshing(false);
    }
  }, [reloadFollowed, reloadHistory, reloadSpecial]);
  const historyCovers = new Map<string, string>();
  for (const room of [...followed.rooms, ...special.entries]) {
    if (room.cover) historyCovers.set(roomKey(room.platform, room.roomId), room.cover);
  }

  useDismissableLayer({
    open: isDanmakuSettingsOpen,
    onClose: () => setDanmakuSettingsOpen(false),
    layerRef: danmakuSettingsRef,
    closeOnPointerDown: !danmakuKeywordsDirty,
  });
  useDismissableLayer({
    open: isHistoryOpen,
    onClose: () => setHistoryOpen(false),
    layerRef: historyRef,
  });

  const clearImmersiveExitTimer = useCallback((): void => {
    if (immersiveExitTimerRef.current !== null) {
      window.clearTimeout(immersiveExitTimerRef.current);
      immersiveExitTimerRef.current = null;
    }
  }, []);

  const hideImmersiveExit = useCallback((): void => {
    clearImmersiveExitTimer();
    setImmersiveExitVisible(false);
  }, [clearImmersiveExitTimer]);

  const showImmersiveExit = useCallback((): void => {
    setImmersiveExitVisible(true);
    clearImmersiveExitTimer();
    immersiveExitTimerRef.current = window.setTimeout(() => {
      immersiveExitTimerRef.current = null;
      setImmersiveExitVisible(false);
    }, IMMERSIVE_EXIT_HIDE_MS);
  }, [clearImmersiveExitTimer]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const command = getWorkspaceShortcut(event);
      // 即使弹层/输入框阻止业务动作，也消费保留键，避免退回 Chromium 默认刷新/关窗。
      if (command) event.preventDefault();
      if (
        document.querySelector('[role="dialog"]') ||
        settingsSection ||
        scenesOpen ||
        replaceKey ||
        isTaskOpen ||
        isHistoryOpen ||
        isDanmakuSettingsOpen
      )
        return;
      if (event.repeat || event.isComposing) return;
      if (command) {
        if (command === 'refresh' && activeView === 'home') void refreshHome();
        if (command === 'new-window') window.api.window.openNew();
        if (command === 'room-input') {
          setImmersive(false);
          // 退出沉浸后等待输入框重新可见，再转移焦点。
          window.requestAnimationFrame(() => {
            roomInputRef.current?.focus();
            roomInputRef.current?.select();
          });
        }
        return;
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isEditableTarget(event.target) &&
        (event.key === '?' || event.key === 'F1')
      ) {
        event.preventDefault();
        setSettingsSection('shortcuts');
        return;
      }
      if (event.key === 'Escape') {
        if (document.querySelector('.room-context-menu')) return;
        if (pending) setPending(null);
        else if (drawer) setDrawer(false);
        else if (zoomKey) setZoom(null);
        else setImmersive(false);
        return;
      }
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      if (
        liveVisible &&
        !event.shiftKey &&
        (!yubaSplit || splitShortcutPane === 'live') &&
        (event.key.toLowerCase() === 'b' ||
          (event.key === 'Tab' && !isInteractiveTarget(event.target)))
      ) {
        event.preventDefault();
        setPending(null);
        setDrawer((open) => !open);
        return;
      }
      if (event.shiftKey || !liveVisible || event.key.toLowerCase() !== 'f' || streams.length === 0)
        return;

      event.preventDefault();
      setHistoryOpen(false);
      setTaskOpen(false);
      setDanmakuSettingsOpen(false);
      setImmersive((value) => !value);
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    streams.length,
    drawer,
    pending,
    zoomKey,
    yubaSplit,
    splitShortcutPane,
    settingsSection,
    scenesOpen,
    replaceKey,
    isTaskOpen,
    isHistoryOpen,
    isDanmakuSettingsOpen,
    activeView,
    liveVisible,
    refreshHome,
  ]);

  useEffect(() => {
    if (isImmersive && streams.length === 0) setImmersive(false);
  }, [isImmersive, streams.length]);

  useEffect(() => {
    if (!isImmersive) {
      hideImmersiveExit();
      return undefined;
    }

    showImmersiveExit();
    return clearImmersiveExitTimer;
  }, [clearImmersiveExitTimer, hideImmersiveExit, isImmersive, showImmersiveExit]);

  const canAdd = canAddStream(streams.length);
  const canSubmit = roomId.trim().length > 0;
  const roomQuery = roomId.trim();
  // 房间号和直播间链接直接提交，其余输入按主播名/直播间标题去斗鱼搜索。
  const roomQueryIsDirect = /^\d+$/.test(roomQuery) || /[/:]/.test(roomQuery);
  const roomSearchEnabled = !roomSearchComposing && roomQuery.length > 0 && !roomQueryIsDirect;
  // 搜索不随焦点开关，失焦后再聚焦可以立刻复用上次结果；只有下拉跟着焦点显示。
  const roomSearchVisible = roomSearchOpen && roomSearchEnabled;
  const roomSearch = useRoomSearch(roomId, roomSearchEnabled);
  const roomSearchRows = Math.min(roomSearch.items.length, MAX_SEARCH_ROWS);
  // 结果还没回来时先按“搜索中”展示，避免闪一下“没有找到”。
  const roomSearchPending = roomSearch.loading || roomSearch.settledQuery !== roomQuery;
  const effectiveMainKey = streams.some(
    (entry) => mainStreamKey !== null && streamKey(entry.playback) === mainStreamKey,
  )
    ? mainStreamKey
    : streams[0]
      ? streamKey(streams[0].playback)
      : null;

  useEffect(() => {
    saveStreamLayoutMode(layoutMode);
  }, [layoutMode]);

  const main = layoutMode === 'focus' && streams.length > 1 ? effectiveMainKey : null;
  const linked = useMainPlayback(
    grid,
    mainPreferences.preferences,
    main,
    zoomKey,
    liveVisible,
    restoring || applyingQuality,
  );
  function closeDrawer() {
    setDrawer(false);
    setPending(null);
    dragged.current = null;
  }

  async function replaceRoom(key: string, target: Pick<Station, 'platform' | 'roomId'>) {
    const message = await replaceStream(
      key,
      newRoomOptions(target.platform, target.roomId, key !== effectiveMainKey),
      (playback) => {
        recordVisit({
          platform: playback.platform,
          roomId: playback.roomId,
          title: playback.title,
          anchorName: playback.anchorName,
          cover: playback.cover,
        });
        const next = streamKey(playback);
        setMainStreamKey((current) => (current === key ? next : current));
        setZoom((current) => (current === key ? next : null));
        setLocated({ key: next });
        setPending(null);
      },
    );
    return message === ADD_CANCELLED ? null : message;
  }

  async function switchRoom(key: string, room: Station) {
    if (restoring || isAdding) return;
    const message = await replaceRoom(key, room);
    if (message) notify(message, 'error');
  }

  // 关键词变化后旧的选中行不再有意义。
  useEffect(() => {
    setRoomSearchHighlight(-1);
  }, [roomId]);

  async function handleAdd(
    targetPlatform: StreamPlatform,
    targetRoomId: string,
    station?: Station,
  ): Promise<void> {
    if (restoring) return;
    let target;
    try {
      target = parseRoomInput(targetRoomId, targetPlatform);
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : '直播间链接不合法', 'error');
      return;
    }
    setPlatform(target.platform);
    const id = roomKey(target.platform, target.roomId);
    if (streams.some((entry) => streamKey(entry.playback) === id)) {
      locateRoom(id);
      return;
    }
    if (!canAdd) {
      setPending(station ?? { ...target, name: target.roomId, title: '' });
      setDrawer(true);
      showOpenedRoom();
      return;
    }
    const message = await addStream(
      newRoomOptions(target.platform, target.roomId, streams.length > 0),
      (playback) => {
        recordVisit({
          platform: playback.platform,
          roomId: playback.roomId,
          title: playback.title,
          anchorName: playback.anchorName,
          ...(playback.cover ? { cover: playback.cover } : {}),
        });
      },
    );
    if (message) {
      if (message === ADD_CANCELLED) return;
      notify(message, 'error');
      return;
    }
    setRoomId('');
    setZoom(null);
    setPending(null);
    showOpenedRoom();
  }

  function showOpenedRoom(): void {
    dismissRoomSearch();
    setActiveView(showLiveWorkspace);
  }

  function locateRoom(key: string) {
    showOpenedRoom();
    setPending(null);
    setZoom(null);
    setLocated({ key });
  }

  function handleRoomQuickOpen(targetPlatform: StreamPlatform, targetRoomId: string): void {
    void handleAdd(targetPlatform, targetRoomId);
  }

  function handleRoomInputFocus(): void {
    setRoomSearchOpen(true);
  }

  function handleRoomInputBlur(): void {
    setRoomSearchOpen(false);
    setRoomSearchHighlight(-1);
  }

  function dismissRoomSearch(): void {
    roomInputRef.current?.blur();
    handleRoomInputBlur();
  }

  function openSearchItem(item: RoomSearchItem): void {
    dismissRoomSearch();
    setRoomId('');
    void handleAdd(item.platform, item.roomId, item);
  }

  function moveRoomSearchHighlight(step: 1 | -1): void {
    const next = stepSearchHighlight(roomSearchHighlight, step, roomSearchRows);
    if (next < 0) return;
    setRoomSearchHighlight(next);
    window.requestAnimationFrame(() => {
      roomSearchPanelRef.current
        ?.querySelector<HTMLElement>(`[data-search-row="${next}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  }

  function handleRoomInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (!roomSearchVisible) return;
      event.preventDefault();
      event.stopPropagation();
      handleRoomInputBlur();
      return;
    }
    if (!roomSearchVisible) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveRoomSearchHighlight(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter' && roomSearchHighlight >= 0) {
      const target = roomSearch.items[roomSearchHighlight];
      if (!target) return;
      event.preventDefault();
      openSearchItem(target);
    }
  }

  const notificationOpenRef = useRef(handleRoomQuickOpen);
  notificationOpenRef.current = handleRoomQuickOpen;
  useEffect(
    () => window.api.home.onOpenRoom((room) => notificationOpenRef.current('douyu', room)),
    [],
  );

  function handleClearStreams(): void {
    closeDrawer();
    setZoom(null);
    clearLastViewing();
    setLastViewing(null);
    setReplaceKey(null);
    restoreToken.current += 1;
    setRestoring(false);
    clearStreams();
    setActiveView((view) => (isYubaView(view) ? view : 'home'));
  }

  function handleRemoveStream(key: string): void {
    const isLast = streams.length === 1;
    removeStream(key);
    setPending(null);
    if (isLast) {
      clearLastViewing();
      setLastViewing(null);
      setActiveView((view) => (isYubaView(view) ? view : 'home'));
    }
  }

  function handleHistorySelect(entry: RoomHistoryEntry): void {
    setHistoryOpen(false);
    setPlatform(entry.platform);
    setRoomId(entry.roomId);
    void handleAdd(entry.platform, entry.roomId);
  }

  function handleReload(key: string): void {
    void reloadStream(key).then((message) => {
      if (message) notify(message, 'info');
    });
  }

  function enterImmersive(): void {
    if (streams.length === 0) return;
    setHistoryOpen(false);
    setTaskOpen(false);
    setDanmakuSettingsOpen(false);
    setActiveView(showLiveWorkspace);
    setImmersive(true);
  }

  function toggleImmersive(): void {
    if (isImmersive) {
      setImmersive(false);
      return;
    }
    enterImmersive();
  }

  function handleStreamOptionsChange(key: string, patch: Partial<StreamResolveOptions>): void {
    void setStreamOptions(key, patch).then((message) => {
      if (message) notify(message, 'info');
    });
  }

  function focusRoomInput(): void {
    roomInputRef.current?.focus();
    roomInputRef.current?.select();
  }

  function addButtonLabel(): string {
    if (restoring) return '载入组合…';
    if (isAdding) return '解析中…';
    if (!canAdd) return '换台';
    return streams.length > 0 ? '添加' : '播放';
  }

  function addButtonIcon(): 'loading' | 'plus' | 'play' {
    if (isAdding) return 'loading';
    return streams.length > 0 ? 'plus' : 'play';
  }

  const currentViewing: ViewingScene | null = streams.length
    ? {
        id: 'last',
        name: '上次观看',
        layout: layoutMode,
        mainKey: effectiveMainKey,
        rooms: streams.map((entry) => ({
          platform: entry.playback.platform,
          roomId: entry.playback.roomId,
          ...entry.options,
          volume: volumes[streamKey(entry.playback)] ?? 1,
          muted: mutedRooms[streamKey(entry.playback)] === true,
        })),
      }
    : null;
  const viewingJson = JSON.stringify(currentViewing);
  useEffect(() => {
    if (restoring || viewingJson === 'null') return undefined;
    const persist = (): void => {
      const scene = JSON.parse(viewingJson) as ViewingScene;
      saveLastViewing(scene);
      setLastViewing(scene);
    };
    const timer = window.setTimeout(persist, 300);
    window.addEventListener('beforeunload', persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeunload', persist);
    };
  }, [restoring, viewingJson]);

  async function restoreViewing(scene: ViewingScene): Promise<void> {
    const token = ++restoreToken.current;
    closeDrawer();
    setZoom(null);
    clearStreams();
    setRestoring(true);
    setScenesOpen(false);
    setActiveView(showLiveWorkspace);
    setLayoutMode(scene.layout);
    setMainStreamKey(scene.mainKey);
    const failures: string[] = [];
    for (const room of scene.rooms) {
      if (token !== restoreToken.current) return;
      const message = await addStream(room, (playback) =>
        recordVisit({
          platform: playback.platform,
          roomId: playback.roomId,
          title: playback.title,
          anchorName: playback.anchorName,
          ...(playback.cover ? { cover: playback.cover } : {}),
        }),
      );
      if (message === ADD_CANCELLED || token !== restoreToken.current) return;
      if (message) failures.push(`${room.roomId}：${message}`);
    }
    setRestoring(false);
    if (failures.length) {
      const heading = failures.length === scene.rooms.length ? '组合未能打开' : '部分房间未能打开';
      notify(`${heading}\n${failures.join('\n')}`, 'error');
    }
  }
  const restoreViewingRef = useRef(restoreViewing);
  restoreViewingRef.current = restoreViewing;
  useEffect(() => {
    if (attemptedRestore.current) return;
    attemptedRestore.current = true;
    if (autoRestore && lastViewing && !isSecondaryWindow)
      void restoreViewingRef.current(lastViewing);
  }, [autoRestore, lastViewing]);

  return (
    <div
      className={`window-frame${isImmersive ? ' is-immersive' : ''}`}
      onPointerEnter={isImmersive ? showImmersiveExit : undefined}
      onPointerLeave={hideImmersiveExit}
      onPointerMove={isImmersive ? showImmersiveExit : undefined}
    >
      {isSecondaryWindow ? null : <AutoSignRunner account={activeAccount} />}
      <TitleBar>
        <div className="titlebar-tabs" role="tablist" aria-label="工作区视图">
          <button
            type="button"
            role="tab"
            id="home-tab"
            aria-selected={activeView === 'home'}
            aria-controls="home-view"
            className={`titlebar-tab${activeView === 'home' ? ' is-active' : ''}`}
            onClick={() => setActiveView('home')}
          >
            <Icon name="home" size={14} />
            <strong>首页</strong>
          </button>
          <button
            type="button"
            role="tab"
            id="live-tab"
            aria-selected={activeView === 'live'}
            aria-controls="live-view"
            className={`titlebar-tab${activeView === 'live' ? ' is-active' : ''}`}
            onClick={() => setActiveView('live')}
            aria-label={`${isSecondaryWindow ? '副屏' : '直播'}工作台，当前 ${streams.length} 路`}
          >
            <Icon name="live" size={14} />
            <strong>{isSecondaryWindow ? '副屏' : '直播'}</strong>
            <span className="titlebar-count">
              {streams.length}/{MAX_STREAMS}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            id="yuba-tab"
            aria-selected={yubaVisible}
            aria-controls="yuba-view"
            className={`titlebar-tab${yubaVisible ? ' is-active' : ''}`}
            onClick={() => {
              setYubaOpened(true);
              setSplitShortcutPane('yuba');
              setActiveView((view) => {
                if (isYubaView(view)) return view;
                return view === 'live' && streams.length > 0 ? 'yuba-split' : 'yuba';
              });
            }}
          >
            <Icon name="yuba" size={14} />
            <strong>鱼吧</strong>
          </button>
          {liveVisible && streams.length > 1 ? (
            <div className="layout-switch" role="group" aria-label="直播画面布局">
              <button
                type="button"
                className={layoutMode === 'even' ? 'is-active' : ''}
                aria-pressed={layoutMode === 'even'}
                onClick={() => {
                  setZoom(null);
                  setLayoutMode('even');
                }}
                title="所有直播间等分屏幕"
              >
                <Icon name="layoutGrid" size={13} /> 均分
              </button>
              <button
                type="button"
                className={layoutMode === 'focus' ? 'is-active' : ''}
                aria-pressed={layoutMode === 'focus'}
                onClick={() => {
                  setZoom(null);
                  setLayoutMode('focus');
                }}
                title="主直播间占大画面，其他直播间分剩余区域"
              >
                <Icon name="mainView" size={13} /> 主画面
              </button>
            </div>
          ) : null}
        </div>

        {liveVisible && (
          <button
            type="button"
            className="btn ghost titlebar-switch"
            aria-label="快捷换台"
            aria-expanded={drawer}
            aria-controls="quick-switch"
            title="快捷换台（B / Tab）"
            onClick={() => (drawer ? closeDrawer() : setDrawer(true))}
          >
            <Icon name="replaceRoom" size={15} />
            <span>换台</span>
          </button>
        )}
        <form
          className="titlebar-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) void handleAdd(platform, roomId);
          }}
        >
          <PlatformPicker value={platform} onChange={setPlatform} />

          <div className="room-field">
            <Icon name="search" size={15} />
            <input
              ref={roomInputRef}
              value={roomId}
              onChange={(event) => {
                setRoomId(event.target.value);
                // Esc 关掉下拉后继续输入，应该重新弹出来。
                setRoomSearchOpen(true);
              }}
              onFocus={handleRoomInputFocus}
              onBlur={handleRoomInputBlur}
              onKeyDown={handleRoomInputKeyDown}
              onCompositionStart={() => setRoomSearchComposing(true)}
              onCompositionEnd={() => setRoomSearchComposing(false)}
              placeholder={`${roomPlaceholder(platform)} / 主播名`}
              title="输入房间号、主播名或完整直播间链接；主播名会下拉搜索斗鱼结果"
              spellCheck={false}
              role="combobox"
              aria-label={`${platformLabel(platform)}房间号、主播名或直播间链接`}
              aria-autocomplete="list"
              aria-expanded={roomSearchVisible}
              aria-controls="room-search-panel"
              autoComplete="off"
            />
            {roomSearchVisible ? (
              <RoomSearchPanel
                items={roomSearch.items}
                query={roomQuery}
                loading={roomSearchPending && roomSearch.error === null}
                error={roomSearch.error}
                highlighted={roomSearchHighlight}
                panelRef={roomSearchPanelRef}
                onRetry={roomSearch.retry}
                onHighlight={setRoomSearchHighlight}
                onSelect={openSearchItem}
              />
            ) : null}
          </div>

          <div className="history-anchor" ref={historyRef}>
            <button
              type="button"
              className={`btn ghost titlebar-history${isHistoryOpen ? ' is-active' : ''}`}
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={isHistoryOpen}
              aria-haspopup="dialog"
              aria-controls="room-history-panel"
              title="查看访问过的房间"
            >
              <Icon name="history" size={14} />
              历史
            </button>
            {isHistoryOpen ? (
              <RoomHistoryPanel
                entries={roomHistory}
                coverByKey={historyCovers}
                onSelect={handleHistorySelect}
                onRemove={removeHistory}
                onClear={clearHistory}
                onClose={() => setHistoryOpen(false)}
              />
            ) : null}
          </div>

          <button
            type="submit"
            className="btn primary titlebar-add"
            title={addButtonLabel()}
            aria-label={addButtonLabel()}
            disabled={restoring || isAdding || !canSubmit}
          >
            <Icon name={addButtonIcon()} size={15} />
            <span>{addButtonLabel()}</span>
          </button>

          {streams.length > 0 || isAdding || restoring ? (
            <button type="button" className="btn ghost titlebar-clear" onClick={handleClearStreams}>
              清空
            </button>
          ) : null}
        </form>

        <button
          type="button"
          className="btn ghost titlebar-scenes"
          title="观看组合"
          aria-label="观看组合"
          onClick={() => setScenesOpen(true)}
        >
          <Icon name="scenes" size={15} />
          <span>组合</span>
        </button>

        <button
          type="button"
          className="titlebar-new-window"
          onClick={() => window.api.window.openNew()}
          title={`新建副屏窗口（${primaryKey}+N）`}
          aria-label="新建副屏窗口"
          aria-keyshortcuts={`${primaryAria}+N`}
        >
          <Icon name="newWindow" size={17} />
        </button>

        {streams.length > 0 ? (
          <button
            type="button"
            className="titlebar-immersive"
            onClick={enterImmersive}
            title="进入沉浸模式 (F)"
            aria-label="进入沉浸模式"
            aria-keyshortcuts="F"
          >
            <Icon name="enterImmersive" size={14} />
            <span>沉浸</span>
          </button>
        ) : null}

        <button
          type="button"
          className="titlebar-new-window"
          title="设置"
          aria-label="设置"
          onClick={() => setSettingsSection('general')}
        >
          <Icon name="settings" size={17} />
        </button>
        <TaskButton open={isTaskOpen} onToggle={() => setTaskOpen((open) => !open)} />

        <AccountBar compact />
      </TitleBar>
      <div className="app-shell">
        <main className={`main${activeView === 'live' ? ' is-live' : ''}`}>
          <div className={`workspace${yubaSplit ? ' is-yuba-split' : ''}`}>
            <section
              id="home-view"
              role="tabpanel"
              aria-labelledby="home-tab"
              className="workspace-view"
              hidden={activeView !== 'home'}
            >
              <HomePage
                active={activeView === 'home'}
                accountsLoading={accountsQuery.isLoading}
                activeAccount={activeAccount}
                followed={followed.rooms}
                followedLoading={followed.loading}
                followedError={followed.error}
                history={roomHistory}
                specials={special.entries}
                specialError={special.error}
                specialBusy={special.busy}
                refreshing={isHomeRefreshing}
                onRefreshHome={() => void refreshHome()}
                onOpen={handleRoomQuickOpen}
                onToggleSpecial={special.toggle}
                onRemoveHistory={removeHistory}
                onClearHistory={clearHistory}
              />
            </section>

            <section
              id="yuba-view"
              role="tabpanel"
              aria-labelledby="yuba-tab"
              className="workspace-view"
              hidden={!yubaVisible}
              onPointerDownCapture={() => setSplitShortcutPane('yuba')}
              onFocusCapture={() => setSplitShortcutPane('yuba')}
            >
              {yubaOpened ? (
                <YubaPage
                  account={activeAccount}
                  visible={yubaVisible}
                  keyboardActive={yubaVisible && (!yubaSplit || splitShortcutPane === 'yuba')}
                  split={yubaSplit}
                  onToggleSplit={() => {
                    setSplitShortcutPane('yuba');
                    setActiveView(yubaSplit ? 'yuba' : 'yuba-split');
                  }}
                  onClose={closeYuba}
                  accountsLoading={accountsQuery.isLoading}
                  accountError={accountsQuery.isError}
                  loginPending={login.isPending}
                  onLogin={() => login.mutate()}
                  onRetryAccounts={() => void refetchAccounts()}
                />
              ) : null}
            </section>

            <section
              id="live-view"
              role={yubaSplit ? 'region' : 'tabpanel'}
              aria-labelledby="live-tab"
              className="workspace-view"
              hidden={!liveVisible}
              onPointerDownCapture={() => setSplitShortcutPane('live')}
              onFocusCapture={() => setSplitShortcutPane('live')}
            >
              <div className="stage">
                {streams.length === 0 ? (
                  <EmptyStage
                    onPickExample={() => {
                      setPlatform('douyu');
                      setRoomId('9999');
                      void handleAdd('douyu', '9999');
                    }}
                  />
                ) : (
                  <StreamGrid
                    streams={streams}
                    playbackVisible={liveVisible}
                    layoutMode={layoutMode}
                    mainKey={effectiveMainKey}
                    immersive={isImmersive}
                    keyboardActive={
                      liveVisible &&
                      (!yubaSplit || splitShortcutPane === 'live') &&
                      !settingsSection &&
                      !scenesOpen &&
                      !replaceKey &&
                      !isTaskOpen &&
                      !isHistoryOpen &&
                      !isDanmakuSettingsOpen
                    }
                    reloadingKeys={reloadingKeys}
                    mutedRooms={linked.mutedRooms}
                    mainDanmaku={Boolean(main && mainPreferences.preferences.danmaku)}
                    onPreview={linked.preview}
                    zoomKey={zoomKey}
                    located={located}
                    onZoom={(key) => {
                      if (mainPreferences.preferences.zoom && streams.length > 1)
                        setZoom(zoomKey === key ? null : key);
                    }}
                    onStationDrop={(key, id) => {
                      const room = dragged.current;
                      dragged.current = null;
                      if (room && id === roomKey(room.platform, room.roomId))
                        void switchRoom(key, room);
                    }}
                    volumes={volumes}
                    soloKey={soloKey}
                    onReload={handleReload}
                    onOptionsChange={handleStreamOptionsChange}
                    onRemove={handleRemoveStream}
                    onSetMain={setMainStreamKey}
                    onToggleMute={linked.toggleMute}
                    onToggleSolo={toggleSolo}
                    onVolumeChange={linked.setVolume}
                    onOpenDanmakuSettings={() => setDanmakuSettingsOpen(true)}
                    onToggleImmersive={toggleImmersive}
                    onRequestAdd={focusRoomInput}
                    onMove={moveStream}
                    onReplace={setReplaceKey}
                  />
                )}
              </div>
              {liveVisible && drawer && (
                <QuickSwitch
                  groups={stationGroups(followed.rooms, special.entries, roomHistory)}
                  streams={streams}
                  pending={pending}
                  refreshing={isHomeRefreshing || followed.loading}
                  busy={restoring || isAdding || reloadingKeys.length > 0}
                  error={followed.error || special.error}
                  onRefresh={() => void refreshHome()}
                  onSelect={(room) => void handleAdd(room.platform, room.roomId, room)}
                  onReplace={(key, room) => void switchRoom(key, room)}
                  onClose={closeDrawer}
                  onCancel={() => setPending(null)}
                  onDrag={(room) => {
                    dragged.current = room;
                  }}
                />
              )}
            </section>
          </div>
        </main>
      </div>

      {isImmersive ? (
        <button
          type="button"
          className={`immersive-exit${isImmersiveExitVisible ? ' is-visible' : ''}`}
          onClick={() => setImmersive(false)}
          title="退出沉浸模式（Esc）"
          aria-label="退出沉浸模式"
          aria-keyshortcuts="Escape"
        >
          <Icon name="exitImmersive" size={14} />
          <span>退出沉浸</span>
        </button>
      ) : null}

      {isTaskOpen ? (
        <div
          className="task-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="签到与领取"
        >
          <TaskPanel
            hasAccount={Boolean(activeAccount && activeAccount.status === 'active')}
            onClose={() => setTaskOpen(false)}
          />
        </div>
      ) : null}

      {settingsSection ? (
        <SettingsPanel
          mainPreferences={mainPreferences}
          section={settingsSection}
          onSectionChange={setSettingsSection}
          onClose={() => setSettingsSection(null)}
          hasRooms={streams.length > 0}
          busy={restoring || isAdding || applyingQuality || reloadingKeys.length > 0}
          onApplyQuality={async (balanced) => {
            setApplyingQuality(true);
            try {
              // 用户主动应用时才重载现有画面；逐路执行，复用原有错误提示和实例失效保护。
              for (const entry of streams) {
                // 面板关闭后仍可清空或替换房间，批量操作不能作用于后来加入的同号房间。
                if (!latestStreams.current.some((item) => item.instanceId === entry.instanceId))
                  continue;
                const key = streamKey(entry.playback);
                const quality = preferredQuality(
                  entry.playback.platform,
                  balanced &&
                    key !==
                      (layoutMode === 'focus' ? effectiveMainKey : streamKey(streams[0]!.playback)),
                );
                if (entry.options.quality !== quality) {
                  const message = await setStreamOptions(key, { quality });
                  if (message) notify(message, 'info');
                }
              }
            } finally {
              setApplyingQuality(false);
            }
          }}
          autoRestore={autoRestore}
          onAutoRestore={(value) => {
            if (!writeStored('douyu-desktop.auto-restore.v1', value)) return false;
            setAutoRestore(value);
            return true;
          }}
        />
      ) : null}
      {scenesOpen ? (
        <ViewingScenesPanel
          current={currentViewing}
          last={lastViewing}
          busy={restoring || isAdding || applyingQuality || reloadingKeys.length > 0}
          onRestore={(scene) => void restoreViewing(scene)}
          onClose={() => setScenesOpen(false)}
        />
      ) : null}

      {replaceKey ? (
        <ReplaceRoomPanel
          platform={
            streams.find((entry) => streamKey(entry.playback) === replaceKey)?.playback.platform ??
            platform
          }
          onClose={() => setReplaceKey(null)}
          onReplace={async (input, selected) => {
            try {
              const target = parseRoomInput(input, selected);
              return await replaceRoom(replaceKey, target);
            } catch (reason) {
              return reason instanceof Error ? reason.message : '替换失败';
            }
          }}
        />
      ) : null}

      {isDanmakuSettingsOpen ? (
        <div className="danmaku-settings-dock" ref={danmakuSettingsRef}>
          <DanmakuSettingsPanel
            onClose={() => setDanmakuSettingsOpen(false)}
            onDirtyChange={setDanmakuKeywordsDirty}
          />
        </div>
      ) : null}
    </div>
  );
}
