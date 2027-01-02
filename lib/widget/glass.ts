/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🪟 glass.ts: how see-through the home screen buttons are, for the little previews in Settings.
 * The same sum as src-tauri/android-widget/…/Glass.kt, which explains it. Change one, change both, then
 * run `node scripts/widget-crosscheck.mjs` and `npm test`.
 */
export type GlassPart = 'main' | 'other' | 'words' | 'panel'

export const GLASS_STEPS = ['Solid', 'A little see-through', 'Half', 'Mostly clear', 'Clear'] as const
export const PANEL_SOLID = [255, 190, 128, 64, 0]
export const BUTTON_SOLID = [255, 230, 204, 179, 153]

const LIGHT: Record<GlassPart, number[]> = {
  main: [1, 0.10, 0.065, 0.035, 0.015],
  other: [1, 0.05, 0.032, 0.018, 0.010],
  words: [1, 0.03, 0.022, 0.015, 0.010],
  panel: [1, 0.012, 0.012, 0.012, 0.012],
}

/** The saved setting is 0 (solid) to 100 (clear). Nearest step, so older settings land somewhere sensible. */
export const glassStep = (clear: number): number => Math.floor((Math.min(100, Math.max(0, clear)) + 12) / 25)

const split = (c: number) => [(c >>> 16) & 255, (c >>> 8) & 255, c & 255]
const join = ([r, g, b]: number[]) => ((255 << 24) | (r << 16) | (g << 8) | b) >>> 0
const light = (rgb: number[]) => {
  const [r, g, b] = rgb.map(v => v / 255).map(s => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const whiteWords = (rgb: number[], solid: number) =>
  1.05 / (light(rgb.map(v => Math.round(v * (solid / 255) + 255 * (1 - solid / 255)))) + 0.05)

function pure(c: number, dull: boolean): number[] {
  const rgb = split(c)
  const milk = Math.min(...rgb) * (dull ? 0.4 : 0.85)
  const rest = rgb.map(v => v - milk)
  const most = Math.max(...rest)
  return most <= 0 ? [255, 255, 255] : rest.map(v => Math.round((v * 255) / most))
}

/** `dull` is for Taupe: it keeps its quiet browns instead of turning caramel. */
export function glassTint(colour: number, step: number, part: GlassPart, dull = false): number {
  if (step === 0) return colour
  const full = pure(colour, dull)
  const most = Math.min(LIGHT[part][step], light(split(colour))) // never brighter than it was when solid
  for (let k = 128; k >= 0; k--) {
    const rgb = full.map(v => Math.round((v * k) / 128))
    if (light(rgb) <= most && (part === 'panel' || whiteWords(rgb, BUTTON_SOLID[step]) >= 4.6)) return join(rgb)
  }
  return join([0, 0, 0])
}

/** For a style attribute. */
export const cssGlass = (colour: number, solid: number): string => `rgba(${split(colour).join(', ')}, ${solid / 255})`
