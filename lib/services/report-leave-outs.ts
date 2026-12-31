/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🏷️ WHAT STAYS OUT OF A REPORT. One answer, used for every kind of thing a report can print.
 *
 * The tag settings promise that NOPE "excludes this entry from analytics and reports". The report only
 * left entries out if you ALSO ticked the tag each time, and even then only for trackers: a journal
 * entry, a lab, an appointment or a tracker you built yourself printed anyway. And the pattern section
 * reprinted your last saved analysis of EVERYTHING, so an unticked tracker could still be talked about.
 *
 * PURE: the golden suite compiles it as-is.
 */
import { unpackTrackerEntries } from './tracker-entries'

/** Always left out. Nobody has to remember to tick it. */
const ALWAYS_LEFT_OUT = 'nope'
const plain = (tag: unknown): string => String(tag).trim().toLowerCase()

/** Does this one thing carry NOPE, or a tag the person chose to leave out? */
export function isLeftOut(entry: any, chosen: string[] = []): boolean {
  if (!Array.isArray(entry?.tags)) return false
  const out = new Set([ALWAYS_LEFT_OUT, ...chosen.map(plain)])
  return entry.tags.some((tag: unknown) => out.has(plain(tag)))
}

/**
 * One saved row's content without the left-out entries, whatever shape it was saved in.
 * null = nothing in it survives.
 */
export function withoutTags(content: any, chosen: string[] = []): any | null {
  let c = content
  if (typeof c === 'string') { try { c = JSON.parse(c) } catch { return content } }
  if (!c || typeof c !== 'object') return content
  if (Array.isArray(c)) {
    const keep = c.filter(e => !isLeftOut(e, chosen))
    return keep.length === c.length ? content : keep.length ? keep : null
  }
  if (isLeftOut(c, chosen)) return null
  // Older rows saved the list itself as text, inside the wrapper (Nova's find).
  if (typeof c.entries === 'string') {
    const inside = withoutTags(c.entries, chosen)
    return inside === null ? null : inside === c.entries ? content : { ...c, entries: inside }
  }
  if (Array.isArray(c.entries) && c.entries.length) {
    const keep = c.entries.filter((e: any) => !isLeftOut(e, chosen))
    return keep.length === c.entries.length ? content : keep.length ? { ...c, entries: keep } : null
  }
  return content
}

/**
 * Whose tags count for a row? An entry with its own list, even an empty one, speaks for itself. The row's tags
 * only speak for a single entry that has none: with several, the row remembers the LAST one's tags, and it may
 * still hold the tags of a neighbour that was deleted.
 */
const rowSpeaks = (row: { content?: any; tags?: string[] }): boolean => {
  const entries = unpackTrackerEntries(row.content)
  return entries.length <= 1 && !Array.isArray(entries[0]?.tags)
}

/** Every tag that could be left out, for the list a person picks from. Same rule as the leaving-out itself. */
export function tagsToOffer(rows: { content?: any; tags?: string[] }[], appsOwn: readonly string[] = []): string[] {
  const all = rows.flatMap(row => [...unpackTrackerEntries(row.content).flatMap(e => e.tags ?? []), ...(rowSpeaks(row) ? row.tags ?? [] : [])])
  return [...new Set(all.filter(t => t && plain(t) !== ALWAYS_LEFT_OUT && !appsOwn.includes(t)))].sort()
}

/** The same for a list of saved rows. */
export function withoutTaggedRows<T extends { content?: any; tags?: string[] }>(rows: T[], chosen: string[] = []): T[] {
  const kept: T[] = []
  for (const row of rows) {
    if (rowSpeaks(row) && isLeftOut(row, chosen)) continue
    const content = withoutTags(row.content, chosen)
    if (content !== null) kept.push(content === row.content ? row : { ...row, content })
  }
  return kept
}

/**
 * May the report reprint the person's last saved analysis? That analysis read every tracker and every tag,
 * so only when this report leaves nothing out. Otherwise the patterns are worked out fresh, from exactly
 * what's in the report.
 */
export function savedAnalysisFits(opts: {
  /** every tracker row on file, any date */ rows: { subcategory?: string; content?: any; tags?: string[]; metadata?: any }[]
  /** storage names of the trackers that were NOT ticked */ untickedKeys: string[]
  chosenTags: string[]
  /** when the analysis was made, and whether it already skipped NOPE entries */ runAt: string
  skippedNope: boolean
}): boolean {
  if (opts.chosenTags.length) return false
  if (opts.rows.some(r => opts.untickedKeys.some(k => r.subcategory === k || r.subcategory?.startsWith(k + '-')))) return false
  // An entry marked NOPE after the analysis was made is still inside it.
  return !opts.rows.some(r =>
    withoutTaggedRows([r])[0] !== r && (!opts.skippedNope || String(r.metadata?.updated_at || '') > opts.runAt))
}
