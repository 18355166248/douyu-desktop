import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { AppLogo } from './AppLogo';
import { useToast } from '../lib/toast';
import type { WindowMode } from '@shared/contracts/viewing';

interface TitleBarProps {
  children?: ReactNode;
}

export function TitleBar({ children }: TitleBarProps): React.JSX.Element {
  const notify = useToast();
  const [maximized, setMaximized] = useState(false);
  const [mode, setMode] = useState<WindowMode>({ alwaysOnTop: false, compact: false });
  useEffect(() => {
    let active = true;
    const apply = (next: WindowMode): void => {
      if (active) setMode(next);
    };
    void window.api.window
      .mode()
      .then(apply)
      .catch(() => {
        if (active) notify('读取窗口状态失败', 'error');
      });
    const unsubscribe = window.api.window.onModeChange(apply);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [notify]);
  useEffect(() => {
    document.documentElement.classList.toggle('is-compact-window', mode.compact);
    return () => document.documentElement.classList.remove('is-compact-window');
  }, [mode.compact]);
  function changeMode(patch: Partial<WindowMode>): void {
    void window.api.window
      .setMode(patch)
      .then(setMode)
      .catch(() => notify('窗口模式切换失败，请重试', 'error'));
  }

  useEffect(() => {
    let active = true;
    const unsubscribe = window.api.window.onMaximizedChange((value) => {
      if (active) setMaximized(value);
    });
    void window.api.window
      .isMaximized()
      .then((value) => {
        if (active) setMaximized(value);
      })
      .catch(() => undefined);

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  function toggleMaximize(): void {
    void window.api.window
      .toggleMaximize()
      .then((value) => setMaximized(value))
      .catch(() => undefined);
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      target.closest(
        'button, input, select, textarea, a, [role="dialog"], [role="menu"], .platform-picker, .room-field, .account-area, .history-anchor, .titlebar-controls',
      ) !== null
    );
  }

  return (
    <header
      className="titlebar"
      onDoubleClick={(event) => {
        if (isInteractiveTarget(event.target)) return;
        toggleMaximize();
      }}
    >
      <div className="titlebar-brand">
        <AppLogo className="titlebar-mark" />
        <div className="titlebar-brand-text">
          <strong>斗鱼多屏</strong>
        </div>
      </div>
      <div className="titlebar-app">{children}</div>
      <div className="titlebar-drag" aria-hidden="true" />
      <div className="titlebar-controls">
        <button
          type="button"
          className={`titlebar-button${mode.alwaysOnTop ? ' is-active' : ''}`}
          aria-label="窗口置顶"
          aria-pressed={mode.alwaysOnTop}
          title={mode.alwaysOnTop ? '取消置顶' : '窗口置顶'}
          onClick={() => changeMode({ alwaysOnTop: !mode.alwaysOnTop })}
        >
          <Icon name={mode.alwaysOnTop ? 'unpin' : 'pin'} size={14} />
        </button>
        <button
          type="button"
          className="titlebar-button"
          aria-label={mode.compact ? '退出小窗' : '进入小窗'}
          aria-pressed={mode.compact}
          title={mode.compact ? '退出小窗' : '进入小窗'}
          onClick={() => changeMode({ compact: !mode.compact })}
        >
          <Icon name={mode.compact ? 'exitCompact' : 'enterCompact'} size={15} />
        </button>
        <div className="window-tools" role="group" aria-label="窗口控制">
          <button
            type="button"
            data-action="minimize"
            onClick={() => window.api.window.minimize()}
            aria-label="最小化窗口"
            title="最小化"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8h9" />
            </svg>
          </button>
          <button
            type="button"
            data-action="toggleMaximize"
            onClick={toggleMaximize}
            aria-label={maximized ? '还原窗口' : '最大化窗口'}
            title={maximized ? '还原' : '最大化'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d={maximized ? 'M3 6.5h3.5V3m3 10V9.5H13' : 'M3 7V3h4m2 10h4V9'} />
            </svg>
          </button>
          <button
            type="button"
            data-action="close"
            onClick={() => window.api.window.close()}
            aria-label="关闭窗口"
            title="关闭"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8m0-8-8 8" />
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}
