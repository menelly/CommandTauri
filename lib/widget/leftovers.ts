/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🧹 leftovers.ts: when a profile was deleted but the phone wouldn't erase its buttons, remember the
 * mailbox's random id (it says nothing about whose it was) and try again next time anybody signs in.
 */
import type { HomeButtonsBridge } from './bridge'

const KEY = 'chaos-buttons-to-erase'

const read = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}
const write = (boxes: string[]) => {
  try { if (boxes.length) localStorage.setItem(KEY, JSON.stringify(boxes)); else localStorage.removeItem(KEY) } catch { /* next time */ }
}

/** Erase a mailbox that belongs to nobody any more. false = it wouldn't go, and we'll try again later. */
export async function eraseMailbox(phone: HomeButtonsBridge, box: string): Promise<boolean> {
  try { await phone.remove(box); return true } catch { write([...new Set([...read(), box])]); return false }
}

export async function removeLeftoverMailboxes(phone: HomeButtonsBridge): Promise<void> {
  const boxes = read()
  if (!boxes.length) return
  const still: string[] = []
  for (const box of boxes) try { await phone.remove(box) } catch { still.push(box) }
  write(still)
}
