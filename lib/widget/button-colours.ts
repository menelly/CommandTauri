/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🎨 button-colours.ts: the person's own theme, as plain colour numbers Android understands.
 * Any pair too close together to read falls back to Nova's Lavender Sky, as a set.
 */

/** Nova's Lavender Sky. HomeButtons.kt has the same six for a button set that was never given any. */
export const LAVENDER_SKY: Record<string, number> = {
  back: 0xff171221, ink: 0xfffff6ea, strong: 0xffcbb4ff, strongInk: 0xff171221, soft: 0xff33243f, softInk: 0xfffff6ea,
}
/** The theme rooms "taupe" and "taupe-dark", for the preview in Settings. Taupe.kt has the same; a test compares them. */
export const TAUPE: Record<'light' | 'dark', Record<string, number>> = {
  light: { back: 0xffe7e3d9, ink: 0xff39342d, strong: 0xff5d564b, strongInk: 0xffffffff, soft: 0xffdbd4c7, softInk: 0xff39342d },
  dark: { back: 0xff1e150e, ink: 0xffecdcc6, strong: 0xffe2c49c, strongInk: 0xff1e150e, soft: 0xff3a2c1f, softInk: 0xffecdcc6 },
}
const TOKENS: Record<string, string> = {
  back: '--card', ink: '--card-foreground', strong: '--primary', strongInk: '--primary-foreground',
  soft: '--secondary', softInk: '--secondary-foreground',
}

/** How far apart two colours are to the eye: 1 (the same) to 21 (black on white). 4.5 is readable. */
export function contrast(a: number, b: number): number {
  const light = (c: number) => [16, 8, 0]
    .map(s => ((c >>> s) & 255) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Readable on every button? If not, use the fallback set. */
export const readableOr = (c: Record<string, number>, fallback = LAVENDER_SKY): Record<string, number> =>
  Object.values(c).every(Number.isFinite) && Object.keys(c).length === 6 &&
  contrast(c.back, c.ink) >= 4.5 && contrast(c.strong, c.strongInk) >= 4.5 && contrast(c.soft, c.softInk) >= 4.5
    ? c : fallback

/** Read the theme that's on the screen right now. */
export function themeColours(): Record<string, number> {
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.transition = 'none'
  document.body.appendChild(probe)
  const found: Record<string, number> = {}
  for (const [name, token] of Object.entries(TOKENS)) {
    probe.style.color = `hsl(var(${token}))`
    const rgb = getComputedStyle(probe).color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
    found[name] = rgb ? ((0xff << 24) | (+rgb[1] << 16) | (+rgb[2] << 8) | +rgb[3]) >>> 0 : NaN
  }
  probe.remove()
  return readableOr(found)
}
