import { useEffect, useState } from 'react';
import { useToast } from '../../lib/toast';
import { loadPlaybackPreferences, savePlaybackPreferences } from '../player/playbackPreferences';
import type { PlaybackPreferences } from '../player/playbackPreferences';
import type { MainPreferences, useMainPreferences } from '../player/useMainPlayback';

const options: [keyof MainPreferences, string][] = [
  ['audio', '声音跟随主画面'],
  ['danmaku', '仅主画面显示弹幕'],
  ['primaryQuality', '主画面自动切换原画'],
  ['secondaryQuality', '副画面自动切换高清'],
  ['zoom', '双击画面临时放大'],
  ['hover', '鼠标悬停半秒临时独听'],
];

export function PlaybackSettings({
  mainPreferences,
  busy,
  hasRooms,
  onApplyQuality,
}: {
  mainPreferences: ReturnType<typeof useMainPreferences>;
  busy: boolean;
  hasRooms: boolean;
  onApplyQuality: (balanced: boolean) => Promise<void>;
}): React.JSX.Element {
  const [preferences, setPreferences] = useState(loadPlaybackPreferences);
  const notify = useToast();
  useEffect(() => {
    const refresh = () => setPreferences(loadPlaybackPreferences());
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  function updatePreferences(patch: Partial<PlaybackPreferences>): void {
    const next = { ...preferences, ...patch };
    if (!savePlaybackPreferences(next)) {
      notify('无法保存播放偏好，请检查本地存储空间', 'error');
      return;
    }
    setPreferences(next);
  }
  return (
    <>
      <fieldset className="playback-preferences">
        <legend>主画面联动</legend>
        {options.map(([name, label]) => (
          <label className="viewing-check" key={name}>
            <input
              type="checkbox"
              checked={mainPreferences.preferences[name]}
              onChange={(event) => {
                if (!mainPreferences.update(name, event.target.checked))
                  notify('无法保存联动设置', 'error');
              }}
            />
            {label}
          </label>
        ))}
        <p>
          切换主画面 2
          秒后申请画质，实际档位由平台决定。放大时声音和弹幕按上述设置临时跟随，画质保持不变。手动独听优先。
        </p>
      </fieldset>
      <fieldset className="playback-preferences" disabled={busy}>
        <legend>播放偏好</legend>
        <label className="viewing-check">
          <input
            type="checkbox"
            checked={preferences.balancedQuality}
            onChange={(event) => updatePreferences({ balancedQuality: event.target.checked })}
          />
          多路省流：首路原画，后续新增房间高清
        </label>
        <label className="viewing-check">
          <input
            type="checkbox"
            checked={preferences.muteNewRooms}
            onChange={(event) => updatePreferences({ muteNewRooms: event.target.checked })}
          />
          新增 / 替换房间默认静音
        </label>
        <label className="viewing-check">
          默认音量 {Math.round(preferences.volume * 100)}%
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            aria-label="默认音量"
            value={Math.round(preferences.volume * 100)}
            onChange={(event) => updatePreferences({ volume: Number(event.target.value) / 100 })}
          />
        </label>
        <p>已有房间沿用记忆的画质和音量；组合恢复按组合配置播放。虎牙保持当前唯一画质。</p>
        <button
          type="button"
          className="btn ghost"
          disabled={!hasRooms || busy}
          onClick={() => void onApplyQuality(preferences.balancedQuality)}
        >
          将画质策略应用到当前画面
        </button>
        <p>
          开启省流时，当前主画面请求原画，其余请求高清；关闭时全部请求原画。均分布局取首路，实际画质取决于平台。应用会重新加载，自动切换由上方联动设置控制。
        </p>
      </fieldset>
    </>
  );
}
