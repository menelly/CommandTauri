/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✏️ When somebody corrects a result on the review screen, the WHOLE result changes with it.
 *
 * Only the text used to change. The number underneath and the High/Low mark stayed as the reader
 * first had them, so a corrected result could still be listed as normal, or as abnormal.
 */

export interface CorrectableLab {
  value?: number | null
  value_text: string
  reference_low?: number | null
  reference_high?: number | null
  flag?: string
  is_abnormal?: boolean
  needs_typo_check?: boolean
}

export function correctLabValue<T extends CorrectableLab>(lab: T, typed: string): T {
  const text = typed.trim()
  // "13.4", "<4", "1,200" are numbers. "Positive" and "3+" are words, and stay words.
  const plain = /^[<>]?\s*\d[\d,]*(?:\.\d+)?$/.test(text)
  const value = plain ? parseFloat(text.replace(/[<>,\s]/g, '')) : null
  const low = lab.reference_low ?? null
  const high = lab.reference_high ?? null
  const next = { ...lab, value, value_text: typed, needs_typo_check: text === '' ? lab.needs_typo_check : false }
  // No range to compare with, or not a number: keep whatever the lab itself printed.
  if (value === null || (low === null && high === null)) return next
  const flag = low !== null && value < low ? 'L' : high !== null && value > high ? 'H' : ''
  return { ...next, flag, is_abnormal: flag !== '' }
}
