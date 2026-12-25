import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { z } from 'zod';
import { streamKey } from '../../lib/streamIdentity';
import { preferredQuality } from './playbackPreferences';
import { readStored, writeStored } from './viewingStorage';
import type { UseStreamGridResult } from './useStreamGrid';

const key = 'douyu-desktop.main-playback.v1';
const schema = z.object({
  audio: z.boolean().default(false),
  danmaku: z.boolean().default(false),
  primaryQuality: z.boolean().default(false),
  secondaryQuality: z.boolean().default(false),
  zoom: z.boolean().default(true),
  hover: z.boolean().default(false),
});
export type MainPreferences = z.infer<typeof schema>;
function readPreferences(): MainPreferences {
  const result = schema.safeParse(readStored(key));
  return result.success ? result.data : schema.parse({});
}

export function useMainPreferences() {
  const [preferences, setPreferences] = useState(readPreferences);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (!event.key || event.key === key) setPreferences(readPreferences());
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  function update(name: keyof MainPreferences, checked: boolean): boolean {
    const next = { ...preferences, [name]: checked };
    if (!writeStored(key, next)) return false;
    setPreferences(next);
    return true;
  }
  return { preferences, update };
}

export function useMainPlayback(
  grid: UseStreamGridResult,
  preferences: MainPreferences,
  main: string | null,
  zoom: string | null,
  visible: boolean,
  busy: boolean,
) {
  const { streams, soloKey, mutedRooms, reloadingKeys } = grid;
  const [hover, setHover] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const listen = preferences.hover && visible && streams.length > 1 && !soloKey;
  function preview(target: string | null) {
    window.clearTimeout(timer.current);
    setHover(null);
    if (target && listen) timer.current = window.setTimeout(() => setHover(target), 500);
  }
  useEffect(() => {
    const reset = () => {
      window.clearTimeout(timer.current);
      setHover(null);
    };
    reset();
    window.addEventListener('blur', reset);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('blur', reset);
    };
  }, [listen, main, zoom]);

  const audioKey = !soloKey && preferences.audio ? (zoom ?? main) : null;
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  useEffect(() => setOverrides({}), [audioKey]);
  const hovered =
    listen && streams.some((entry) => streamKey(entry.playback) === hover) ? hover : null;
  const output = { ...mutedRooms };
  for (const entry of streams) {
    const id = streamKey(entry.playback);
    if (hovered) output[id] = id !== hovered;
    else if (audioKey) output[id] = overrides[id] ?? id !== audioKey;
  }
  function adjust(id: string, muted: boolean) {
    preview(null);
    if (audioKey) setOverrides((current) => ({ ...current, [id]: muted }));
  }

  // 平台可能返回较低档位。同一房间在目标档位不变时只申请一次。
  const plan = streams.map((entry) => {
    const { platform } = entry.playback;
    const id = streamKey(entry.playback);
    const secondary = id !== main;
    const linked = main && (secondary ? preferences.secondaryQuality : preferences.primaryQuality);
    const quality = linked ? preferredQuality(platform, secondary) : null;
    return { id, instance: entry.instanceId, quality };
  });
  const signature = JSON.stringify(plan);
  const previous = useRef(new Map<number, string | null>());
  const apply = useEffectEvent(() => {
    const next = new Map<number, string | null>();
    for (const { id, instance, quality } of plan) {
      next.set(instance, quality);
      if (previous.current.get(instance) === quality) continue;
      const entry = streams.find((item) => item.instanceId === instance);
      if (
        !entry ||
        (entry.linkedQuality ?? entry.options.quality) === (quality ?? entry.options.quality)
      )
        continue;
      void grid.applyLinkedQuality(id, quality);
    }
    previous.current = next;
  });
  const pending = busy || reloadingKeys.length > 0;
  useEffect(() => {
    if (pending) return;
    const timeout = window.setTimeout(apply, 2000);
    return () => window.clearTimeout(timeout);
  }, [signature, pending]);

  return {
    mutedRooms: output,
    preview,
    toggleMute(id: string) {
      const muted = !output[id];
      adjust(id, muted);
      if (!audioKey || (!muted && grid.volumes[id] === 0)) grid.setMuted(id, muted);
    },
    setVolume(id: string, value: number) {
      adjust(id, value <= 0);
      grid.setVolume(id, value);
    },
  };
}
