// The client's sound settings, kept on this device: whether sound is on, and how loud. Validated on the way in; anything
// unreadable falls back to the defaults (sound on at a low volume, but nothing plays before the client's first click).
import { readJson, writeJson } from '../../storage/storage'
import type { KeyValueStore } from '../../storage/storage'

export const SOUND_KEY = 'haunted-bench:sound'

export interface SoundPrefs {
  readonly muted: boolean
  /** 0 to 1. */
  readonly volume: number
}

export const DEFAULT_SOUND: SoundPrefs = { muted: false, volume: 0.45 }

export function loadSoundPrefs(store: KeyValueStore | null): SoundPrefs {
  const read = readJson(store, SOUND_KEY)
  if (read.status !== 'found') return DEFAULT_SOUND
  const v = read.value as Record<string, unknown> | null
  if (!v || typeof v !== 'object' || typeof v['muted'] !== 'boolean' || typeof v['volume'] !== 'number' || !Number.isFinite(v['volume'])) return DEFAULT_SOUND
  return { muted: v['muted'], volume: Math.min(1, Math.max(0, v['volume'])) }
}

export function saveSoundPrefs(store: KeyValueStore | null, prefs: SoundPrefs): void {
  writeJson(store, SOUND_KEY, { muted: prefs.muted, volume: Math.min(1, Math.max(0, prefs.volume)) })
}
