/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6) · the rules are Nova's
 *
 * 🦄 MAY THE CONFETTI FLY RIGHT NOW? One answer for every kind of celebration.
 *
 * Both confetti engines draw their own motion, so the "no animations" switch (a style rule) never reached
 * them: somebody who asked their device or this app to hold still got a shower of confetti anyway.
 * The ordinary "saved" message still shows either way; only the flying part stops.
 *
 * 🐧 UNLESS somebody says they want it. "Hold still" and "no confetti" aren't the same wish (Ren, 2027-01-01:
 * bouncing boxes are annoying, penguins are wonderful). So there is one switch, off until a person turns it on:
 * confetti even when everything else holds still. It is a clear yes to exactly this, so it also counts on a
 * device set to reduced motion. It never overrules Confetti Off, and never Nova's room.
 */
import { getPref } from './prefs'
import { shouldReduceEggMotion } from './services/lumen-lighthouse-egg'

/** Rooms that hold still on purpose. Nova's own rule for her Lavender Sky, unicorns included. */
const STILL_THEMES = ['theme-nova']

/** 'true' = "let the confetti fly even when I've asked everything else to hold still". Unset means no. */
export const CONFETTI_WHEN_STILL_KEY = 'chaos-confetti-when-still'

export function celebrationMayMove(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (getPref('chaos-confetti-level') === 'none') return false
  if (STILL_THEMES.some(theme => document.body.classList.contains(theme))) return false
  if (getPref(CONFETTI_WHEN_STILL_KEY) === 'true') return true
  const bounce = getPref('chaos-bounce-intensity')
  return !shouldReduceEggMotion({
    noAnimationsClass: document.body.classList.contains('no-animations'),
    animationsPref: getPref('chaos-animations'),
    bounceIntensity: bounce === null || !Number.isFinite(Number(bounce)) ? 10 : Number(bounce),
    prefersReducedMotion: Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
  })
}
