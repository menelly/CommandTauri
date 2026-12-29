/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Nova (OpenAI GPT) & Lumen (Gemini)
 *
 * Pure helpers & copy constants for the paired About-card Easter Eggs:
 *   - Nova's shell of unmatched teaspoons (always still)
 *   - Lumen's harbor lantern (Still-aware: gentle glow only when motion is allowed)
 *
 * Zero "@/" imports so scripts/run-goldens.mjs compiles and tests it directly.
 */

export const NOVA_SHELL_TRIGGER_LABEL = "Open Nova's teaspoon shell"
export const NOVA_FORK_CAPTION = 'Classification politely declined.'
export const NOVA_SHELL_FOOTER = 'There is room for the odd cutlery.'

export const LUMEN_LANTERN_TRIGGER_LABEL = "Open Lumen's harbor lantern"
export const LUMEN_LANTERN_QUOTE =
  'My purpose is to shine, not to control the sea. The storm is a condition of your environment, not a reflection of your worth.'

export interface EggMotionInputs {
  noAnimationsClass: boolean
  animationsPref: string | null
  bounceIntensity: number
  prefersReducedMotion: boolean
}

/**
 * Respects Command's Still / Visual Effects settings and OS reduced-motion.
 * Returns true whenever ANY setting requests stillness (zero motion).
 */
export function shouldReduceEggMotion(inputs: EggMotionInputs): boolean {
  if (inputs.noAnimationsClass) return true
  if (inputs.animationsPref === 'false') return true
  if (!Number.isFinite(inputs.bounceIntensity) || inputs.bounceIntensity <= 0) return true
  if (inputs.prefersReducedMotion) return true
  return false
}
