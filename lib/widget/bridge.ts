/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔌 bridge.ts: the app's side of the wire to the Android home screen buttons.
 * The other side is src-tauri/android-widget/…/WidgetPlugin.kt. This file only passes things along.
 *
 * Anywhere that isn't the Android app, `homeButtons()` is null and nothing here ever runs.
 * Relative imports only, so the plain-node golden tests can load it.
 */
import { isNativeApp } from '../pwa-mode'

/** 'theme' = the person's own colours. Taupe = flat, square, no pictures; 'taupe-auto' follows the phone. */
export type ButtonStyle = 'theme' | 'taupe-light' | 'taupe-dark' | 'taupe-auto'

export interface ButtonSettings {
  look: 'plain' | 'unicorn'
  /** May the home screen show the day count? That means a readable copy outside the PIN. */
  show: boolean
  /** ...and today's Body and Mind numbers too? Only after the person said yes to wording that names them. */
  numbers: boolean
  /** How see-through: 0 = solid, 100 = clear, in five steps (glass.ts). Clearer is also darker. */
  clear: number
  style: ButtonStyle
  colours: Record<string, number>
}
export interface ButtonStatus {
  exists: boolean
  show?: boolean
  numbers?: boolean
  look?: string
  clear?: number
  style?: string
  slots?: OwnButton[]
  /** how many button sets are on the home screen */
  placed?: number
  /** sealed taps waiting to be filed */
  waiting?: number
  /** taps that couldn't be opened */
  unreadable?: number
}
/** What the home screen may show, when the person chose that. */
export interface ShownCopy { count: number; day: string; numbers: { day: string; body: number; mind: number } | null }
/** All the home screen knows about somebody's own button. Not what it opens: that stays in the database. */
export interface OwnButton { slot: 1 | 2 | 3; picture: string; word: string }
export type ButtonSize = 'small' | 'wide' | 'large'
export interface SealedTap { name: string; envelope: string }

export interface HomeButtonsBridge {
  session(unlocked: boolean): Promise<{ wanted: string }>
  status(box: string): Promise<ButtonStatus>
  setup(box: string, key: string, settings: ButtonSettings): Promise<void>
  configure(box: string, settings: ButtonSettings): Promise<void>
  /** Number, picture and word of their own buttons. The whole list, each time. */
  own(box: string, slots: OwnButton[]): Promise<void>
  /** Only the colours. So a theme refresh can never write an old choice back over a new one. */
  recolour(box: string, colours: Record<string, number>): Promise<void>
  show(box: string, copy: ShownCopy): Promise<void>
  /** Erase every readable day count on this phone, until each person's next unlock. */
  hide(): Promise<void>
  take(box: string): Promise<SealedTap[]>
  settle(box: string, filed: string[], unreadable: string[]): Promise<void>
  clearUnreadable(box: string): Promise<void>
  remove(box: string): Promise<void>
  place(box: string, size: ButtonSize): Promise<{ problem: string }>
}

async function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(`plugin:widget|${command}`, args)
}

const android: HomeButtonsBridge = {
  session: unlocked => call('session', { unlocked }),
  status: box => call('status', { box }),
  setup: (box, key, settings) => call('setup', { box, key, ...settings }),
  configure: (box, settings) => call('configure', { box, ...settings }),
  own: (box, slots) => call('own', { box, slots: slots.map(({ slot, picture, word }) => ({ slot, picture, word })) }),
  recolour: (box, colours) => call('recolour', { box, colours }),
  show: (box, copy) => call('show', { box, ...copy }),
  hide: () => call('hide', {}),
  take: async box => (await call<{ taps: SealedTap[] }>('take', { box })).taps,
  settle: (box, filed, unreadable) => call('settle', { box, filed, unreadable }),
  clearUnreadable: box => call('settle', { box, filed: [], unreadable: [], clearUnreadable: true }),
  remove: box => call('remove', { box }),
  place: (box, size) => call('place', { box, size }),
}

let pretend: HomeButtonsBridge | null = null
/** Tests only: a pretend phone. */
export function usePretendPhone(phone: HomeButtonsBridge | null): void { pretend = phone }

/** The wire to the buttons, or null on anything that isn't the Android app. */
export function homeButtons(): HomeButtonsBridge | null {
  if (pretend) return pretend
  if (!isNativeApp() || !/android/i.test(navigator.userAgent)) return null
  return android
}
