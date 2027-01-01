/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude-4.7)
 *
 * Shared "sparkle" celebration — purple confetti + floating emojis. Used
 * by tracker save flows AND the Command Zone task celebration so both
 * surfaces share one visual language.
 *
 * Respects:
 *   - chaos-confetti-level (Off / Subtle / Party / CHAOS) for size/skip
 *   - every "hold still" switch, and Nova's still room (lib/celebration-motion.ts)
 *   - chaos-celebration-emoji  (single-emoji pick, weighted ~60% in pool)
 *
 * Floating emojis are injected directly into document.body as positioned
 * elements so this works outside any React tree without prop drilling.
 */

import confetti from 'canvas-confetti'
import { getPref, setPref, removePref } from '@/lib/prefs'
import { celebrationMayMove } from '@/lib/celebration-motion'

const EMOJI_KEY = 'chaos-celebration-emoji'
const NEUTRAL_POOL = ['✨', '⭐', '💜', '🌟', '🎉']
const DOMINANT_WEIGHT = 0.6
/** Everything has landed by now: the last burst starts at 0.4 s and the paper falls for a few seconds. */
const LONGEST_FLIGHT_MS = 8000

export const AVAILABLE_EMOJIS = [
  '🐧', '🐙', '🌸', '💜', '🌟', '🦭', '🐝', '🦋', '🐱', '⭐', '🦄',
] as const

export type ChosenEmoji = typeof AVAILABLE_EMOJIS[number]

export function getChosenEmoji(): ChosenEmoji | null {
  if (typeof window === 'undefined') return null
  const raw = getPref(EMOJI_KEY)
  if (raw && (AVAILABLE_EMOJIS as readonly string[]).includes(raw)) {
    return raw as ChosenEmoji
  }
  return null
}

export function setChosenEmoji(emoji: ChosenEmoji | null): void {
  if (typeof window === 'undefined') return
  if (emoji === null) removePref(EMOJI_KEY)
  else setPref(EMOJI_KEY, emoji)
}

interface SparkleOptions {
  /** Override the dominant emoji for this single fire (Command Zone uses 'random'). */
  dominantEmoji?: ChosenEmoji | null
  /** Bring your own crowd: the emojis to pick from, and how many at full size (the home page has rockets). */
  emojis?: readonly string[]
  emojiCount?: number
  /** Suppress floating emojis (confetti only). Default false. */
  noEmojis?: boolean
}

export function fireSparkleCelebration(opts: SparkleOptions = {}): void {
  if (typeof window === 'undefined') return
  if (!celebrationMayMove()) return
  const level = getPref('chaos-confetti-level') || 'medium'
  const scale = level === 'low' ? 0.3 : level === 'medium' ? 0.6 : 1.0

  // Triple-burst confetti — center, left, right (matches Command Zone vibe).
  const palette = ['#b19cd9', '#87ceeb', '#dda0dd', '#f0e6ff', '#e6f3ff']
  const sidePalette = ['#b19cd9', '#87ceeb', '#dda0dd']

  confetti({
    particleCount: Math.round(150 * scale),
    spread: 70,
    origin: { y: 0.6 },
    colors: palette,
  })
  const left = setTimeout(() => {
    if (!celebrationMayMove()) return
    confetti({
      particleCount: Math.round(100 * scale),
      angle: 60,
      spread: 55,
      origin: { x: 0 },
      colors: sidePalette,
    })
  }, 200)
  const right = setTimeout(() => {
    if (!celebrationMayMove()) return
    confetti({
      particleCount: Math.round(100 * scale),
      angle: 120,
      spread: 55,
      origin: { x: 1 },
      colors: sidePalette,
    })
  }, 400)

  // ✋ If somebody picks "hold still" (or walks into Nova's room) while it's in the air, it stops there
  // and then: the bursts still waiting, the confetti, and the emojis. (Nova's catch.)
  const emojis: HTMLElement[] = []
  const startedAt = Date.now()
  const watch = setInterval(() => {
    const over = Date.now() - startedAt > LONGEST_FLIGHT_MS
    if (!over && celebrationMayMove()) return
    clearInterval(watch)
    if (over) return
    clearTimeout(left)
    clearTimeout(right)
    confetti.reset()
    emojis.forEach(el => el.remove())
  }, 100)

  if (opts.noEmojis) return

  // Floating emoji rain.
  const dominant = opts.dominantEmoji !== undefined ? opts.dominantEmoji : getChosenEmoji()
  const baseCount = opts.emojiCount ?? 8
  const pool = opts.emojis ?? NEUTRAL_POOL
  const emojiCount = Math.max(1, Math.round(baseCount * scale))
  for (let i = 0; i < emojiCount; i++) {
    const useDominant = dominant && Math.random() < DOMINANT_WEIGHT
    const emoji = useDominant
      ? dominant
      : pool[Math.floor(Math.random() * pool.length)]
    emojis.push(spawnFloatingEmoji(emoji as string, i))
  }
}

function spawnFloatingEmoji(emoji: string, index: number): HTMLElement {
  const el = document.createElement('div')
  el.textContent = emoji
  // Random position in central 80% of viewport.
  const left = 10 + Math.random() * 80
  const top = 10 + Math.random() * 80
  el.style.cssText = [
    'position: fixed',
    `left: ${left}vw`,
    `top: ${top}vh`,
    'font-size: 2.5rem',
    'pointer-events: none',
    'user-select: none',
    'z-index: 9999',
    'opacity: 0',
    'will-change: transform, opacity',
  ].join(';')
  document.body.appendChild(el)
  // 🐧 Flown with the browser's own animate(), not a CSS animation: Static Mode blanks every CSS animation on
  // the page, which left the penguins invisible (opacity 0) for anyone who wants still boxes AND confetti.
  // Whether they may fly at all is decided once, by celebrationMayMove() above.
  el.animate(
    [
      { opacity: 0, transform: 'translateY(0) scale(0.5) rotate(0deg)' },
      { opacity: 1, transform: 'translateY(-10px) scale(1) rotate(-8deg)', offset: 0.15 },
      { opacity: 1, transform: 'translateY(-40px) scale(1) rotate(8deg)', offset: 0.8 },
      { opacity: 0, transform: 'translateY(-80px) scale(0.7) rotate(0deg)' },
    ],
    { duration: 3000, delay: index * 40, easing: 'ease-out', fill: 'forwards' },
  )
  setTimeout(() => el.remove(), 3500 + index * 40)
  return el
}
