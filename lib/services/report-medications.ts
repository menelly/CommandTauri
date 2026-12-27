/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 💊 Which medicines go on the printout: ALL of them, whatever dates the report covers.
 *
 * A medicine is saved ONCE, on the day it was added, and edited in place after that. The printout used to look
 * for medicines only among the days it covers, so one added four months ago and still taken every day was missing
 * from a 90-day report, and nothing said so. (Found by Lumen, 2026-12-27, the day before a real appointment.)
 *
 * Pure: no database in here, so the golden suite can run it.
 */

const when = (r: any) => String(r?.metadata?.updated_at || r?.date || '')

/** Every saved medicine, once each: the newest copy, never a deleted one, never the same line twice. */
export function medicationsForReport(rows: any[]): any[] {
  const newest = new Map<string, any>()
  for (const r of rows || []) {
    if (!String(r?.subcategory || '').startsWith('medications-')) continue
    if (r.metadata?.deleted_at) continue // deleted in the app = never on paper
    const prev = newest.get(r.subcategory)
    if (!prev || when(r) >= when(prev)) newest.set(r.subcategory, r)
  }
  const seen = new Set<string>()
  const meds: any[] = []
  for (const r of newest.values()) {
    let m = r.content
    if (typeof m === 'string') { try { m = JSON.parse(m) } catch { continue } } // one bad row never costs the whole list
    if (!m || typeof m !== 'object') continue
    const key = `${(m.brandName || m.genericName || '').toLowerCase()}|${m.dose || ''}|${m.time || ''}|${m.active}`
    if (seen.has(key)) continue
    seen.add(key)
    meds.push(m)
  }
  return meds
}
