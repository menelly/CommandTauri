/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🧪🏥🩻 mcp-records.ts: labs, medical history and imaging through the AI door.
 *
 * We took the built-in model out because it made numbers up (CHA-466), and said "your own AI can do this".
 * Then nobody opened the door for it. Ren, 2026-12-31: "We took Gemma OUT so your AI could help with adding
 * history/labs/radiology without Gemma hallucinating and then forgot to open that door for you!"
 *
 * 📄 TWO LAYERS, both kept, and neither can erase the other:
 *   1. WHAT THE REPORT SAYS, copied: numbers, units, ranges, the lab's own flags, the radiologist's own words.
 *   2. WHAT YOUR AI THINKS IT MEANS (`aiReads`), signed by which AI and when. It may disagree with the lab. Ren,
 *      same morning: "Half the point of asking Claude is you often know BETTER than a lab what a pattern is."
 *      A disagreement is the feature, so it is never
 *      refused and never blended into layer 1. The person's own read (`myRead`) comes first.
 *
 * 🔎 The app's arithmetic only asks "did you copy that right?" It saves, and hands the question back.
 * What IS refused: something that can't be a copy of a report (no value, a date that doesn't exist, a field
 * nobody knows), because dropping it quietly would look like it was saved.
 *
 * Pure: no "@/" imports, so the golden suite runs it directly.
 */

import { heldBack, labKey, unitKey } from './lab-table'
import { checkLabValueSanity } from './lab-sanity-check'

export const LABS = 'lab-results'
export const HISTORY = 'medical-events'
export const IMAGING = 'imaging'
export type RecordKind = typeof LABS | typeof HISTORY | typeof IMAGING
export const isRecordKind = (category: string, subcategory: string): subcategory is RecordKind =>
  category === 'user' && [LABS, HISTORY, IMAGING].includes(subcategory)
/** Imaging has no page of its own: it lives on the timeline, tagged. */
export const storedUnder = (kind: RecordKind) => (kind === LABS ? LABS : HISTORY)

export const AI_TAG = 'added-by-ai'
const MOST_AT_ONCE = 300

type Obj = Record<string, any>

/** One AI's read of a report, a result or an event. Added to, never written over. */
export interface AiRead {
  by: string
  at: string
  means: string
  worthAttention?: boolean
  askAbout?: string
  tellApart?: string
  /** Taken back: still shown, crossed out, and never printed. */
  withdrawn?: { at: string; by: string; why?: string }
}

export interface NewRecord { date: string; subcategory: string; content: Obj; tags: string[] }
export type Prepared =
  | { ok: false; errors: string[] }
  | { ok: true; toAdd: NewRecord[]; added: string[]; skipped: string[]; pleaseCheck: string[]; summary: string }
export type PreparedEdit =
  | { ok: false; errors: string[] }
  | { ok: true; updated: Obj; changed: string[]; pleaseCheck: string[]; summary: string }

const isObj = (v: unknown): v is Obj => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim())
const plain = (s: unknown) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

export function realDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const [y, m, d] = day.split('-').map(Number)
  const there = new Date(y, m - 1, d) // February 30th turns into March, which is how you can tell
  return y >= 1900 && there.getFullYear() === y && there.getMonth() === m - 1 && there.getDate() === d
}

/** Fields nobody knows get named, never dropped. */
function strangers(o: Obj, known: readonly string[], where: string): string[] {
  const odd = Object.keys(o).filter(k => !known.includes(k))
  return odd.length ? [`${where} doesn't have ${odd.map(k => `"${k}"`).join(', ')}. It understands: ${known.join(', ')}.`] : []
}
function textFields(o: Obj, names: readonly string[], where: string): string[] {
  return names.filter(n => !blank(o[n]) && typeof o[n] !== 'string').map(n => `${where}: "${n}" must be text.`)
}

// ── layer 2: what it might mean ────────────────────────────────────────────

const READ_FIELDS = ['by', 'means', 'worth_attention', 'ask_about', 'tell_apart'] as const
function readFrom(raw: unknown, now: string, where: string): { read?: AiRead; errors: string[] } {
  if (raw === undefined || raw === null) return { errors: [] }
  if (!isObj(raw)) return { errors: [`${where}: "ai_read" must be an object like {"by": "Claude Opus 5.6", "means": "..."}.`] }
  const errors = [...strangers(raw, READ_FIELDS, `${where}: ai_read`), ...textFields(raw, ['by', 'means', 'ask_about', 'tell_apart'], `${where}: ai_read`)]
  if (blank(raw.by)) errors.push(`${where}: ai_read needs "by": your name and model, so the person can see who said it.`)
  if (blank(raw.means)) errors.push(`${where}: ai_read needs "means": what you think it may mean.`)
  if (raw.worth_attention !== undefined && raw.worth_attention !== null && typeof raw.worth_attention !== 'boolean') errors.push(`${where}: "worth_attention" must be true or false.`)
  if (errors.length) return { errors }
  return {
    errors,
    read: {
      by: raw.by.trim(), at: now, means: raw.means.trim(),
      ...(typeof raw.worth_attention === 'boolean' ? { worthAttention: raw.worth_attention } : {}),
      ...(blank(raw.ask_about) ? {} : { askAbout: raw.ask_about.trim() }),
      ...(blank(raw.tell_apart) ? {} : { tellApart: raw.tell_apart.trim() }),
    },
  }
}
const readsOf = (o: Obj): AiRead[] => (Array.isArray(o.aiReads) ? o.aiReads : [])
/** The ones nobody has taken back. Only these count, flag, or reach a doctor. */
export const standingReads = (o: { aiReads?: AiRead[] }): AiRead[] => readsOf(o).filter(r => !r.withdrawn)

// ── layer 1: labs, copied ──────────────────────────────────────────────────

const LAB_FIELDS = ['test_name', 'value', 'unit', 'reference_low', 'reference_high', 'reference_text', 'flag', 'ai_read'] as const
const NUMBER = /^([<>]=?|[≤≥])?\s*(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|-?\.\d+)$/

/** "13.3" → 13.3. "<1.0" → 1.0, and the text keeps the "<". "Negative", "1:160", "2+" → no number, just the words. */
function numberIn(text: string): number | null {
  const m = text.match(NUMBER)
  return m ? parseFloat(m[2].replace(/,/g, '')) : null
}

/** The two ends of a printed range, when it plainly has any. "Negative" has none, and stays as words. */
export function rangeEnds(text: string): { low: number | null; high: number | null } {
  const t = text.replace(/,(?=\d{3}\b)/g, '').trim()
  const two = t.match(/^(-?\d*\.?\d+)\s*(?:-|–|—|to)\s*(-?\d*\.?\d+)(?![\d.]|\s*[:/]\s*\d)/i)
  if (two) return { low: parseFloat(two[1]), high: parseFloat(two[2]) }
  const one = t.match(/^([<>]|[≤≥])\s*(?:=|or\s*=)?\s*(-?\d*\.?\d+)(?![\d.]|\s*:)/i)
  if (!one) return { low: null, high: null }
  const n = parseFloat(one[2])
  return one[1] === '<' || one[1] === '≤' ? { low: null, high: n } : { low: n, high: null }
}

const FLAGS: [RegExp, string][] = [
  [/^(hh|critical(ly)? high|panic high)$/i, 'HH'], [/^(ll|critical(ly)? low|panic low)$/i, 'LL'],
  [/^(h|hi|high|↑)$/i, 'H'], [/^(l|lo|low|↓)$/i, 'L'], [/^(a|abn|abnormal|\*)$/i, 'ABNORMAL'], [/^(crit|critical|c|aa)$/i, 'CRITICAL'],
]
const SAYS_FINE = /^(n|normal|wnl|in range|within range|none)$/i

/** Which side of the range the number is on, or '' when it's inside or there is nothing to compare. */
function sideOf(text: string, value: number | null, low: number | null, high: number | null): 'H' | 'L' | '' {
  if (value === null) return ''
  if (/^[<≤]/.test(text)) return low !== null && value <= low ? 'L' : ''   // "<10" against 0-5 could be either, so it says nothing
  if (/^[>≥]/.test(text)) return high !== null && value >= high ? 'H' : ''
  if (low !== null && value < low) return 'L'
  if (high !== null && value > high) return 'H'
  return ''
}

function labRow(raw: unknown, i: number, now: string): { row?: Obj; errors: string[]; check: string[] } {
  const where = isObj(raw) && typeof raw.test_name === 'string' && raw.test_name.trim() ? `"${raw.test_name.trim()}"` : `Result ${i + 1}`
  if (!isObj(raw)) return { errors: [`${where} must be an object with test_name and value.`], check: [] }
  const errors = [...strangers(raw, LAB_FIELDS, where), ...textFields(raw, ['test_name', 'unit', 'reference_text', 'flag'], where)]
  if (blank(raw.test_name)) errors.push(`${where} needs a test_name, copied from the report.`)
  if (blank(raw.value) || !['string', 'number'].includes(typeof raw.value) || (typeof raw.value === 'number' && !Number.isFinite(raw.value))) {
    errors.push(`${where} needs a value, copied from the report: a number, or its words, like "Negative", "<1.0" or "1:160". If the report has none, leave the test out.`)
  }
  for (const end of ['reference_low', 'reference_high']) {
    if (!blank(raw[end]) && (typeof raw[end] !== 'number' || !Number.isFinite(raw[end]))) errors.push(`${where}: "${end}" must be a number, or left out. A range that's words goes in reference_text.`)
  }
  const { read, errors: readErrors } = readFrom(raw.ai_read, now, where)
  errors.push(...readErrors)
  if (errors.length) return { errors, check: [] }

  const check: string[] = []
  const unit = blank(raw.unit) ? '' : raw.unit.trim()
  let text = String(raw.value).trim()
  if (unit && text.toLowerCase().endsWith(unit.toLowerCase()) && numberIn(text.slice(0, -unit.length).trim()) !== null) text = text.slice(0, -unit.length).trim()
  const value = numberIn(text)

  const printed = blank(raw.reference_text) ? '' : raw.reference_text.trim()
  const ends = rangeEnds(printed)
  const low: number | null = blank(raw.reference_low) ? ends.low : raw.reference_low
  const high: number | null = blank(raw.reference_high) ? ends.high : raw.reference_high
  if ((ends.low !== null && low !== ends.low) || (ends.high !== null && high !== ends.high)) check.push(`${where}: reference_text says "${printed}" but the numbers given are ${low ?? 'none'} to ${high ?? 'none'}. Which does the report print?`)
  if (low !== null && high !== null && low > high) check.push(`${where}: the range runs from ${low} down to ${high}. Are those two swapped?`)
  const reference = printed || (low !== null && high !== null ? `${low}-${high}` : high !== null ? `<= ${high}` : low !== null ? `>= ${low}` : '')

  // The lab's own flag, as printed. When the report printed none, being outside its range is arithmetic, and the
  // app marks it the way it does for every imported PDF. The AI's opinion never lands here: it has its own place.
  const given = blank(raw.flag) ? '' : raw.flag.trim()
  const known = FLAGS.find(([re]) => re.test(given))?.[1]
  const side = sideOf(text, value, low, high)
  const flag = known ?? (given && !SAYS_FINE.test(given) ? given : side)
  if (value !== null && (low !== null || high !== null) && given) {
    const points = /^H/.test(known ?? '') ? 'H' : /^L/.test(known ?? '') ? 'L' : ''
    if ((points && points !== side) || (SAYS_FINE.test(given) && side)) check.push(`${where}: the report's flag is "${given}", and ${text} against ${reference} doesn't match that. Please look at the number, the range and the flag again.`)
  }
  const sane = checkLabValueSanity({ testName: raw.test_name.trim(), value, valueText: text, unit, referenceLow: low, referenceHigh: high } as any)
  if (!sane.ok) check.push(`${where}: ${sane.reason}. Is that exactly what the report says?`)

  return {
    errors, check,
    row: {
      test_name: raw.test_name.trim(), value, value_text: text, unit,
      reference_low: low, reference_high: high, reference_text: reference,
      flag, ...(given && !known && given !== flag ? { printed_flag: given } : {}), is_abnormal: Boolean(flag), context: 'Copied from the report by your AI', confidence: 1,
      ...(sane.ok ? {} : { needs_typo_check: true, typo_check_reason: sane.reason, typo_check_severity: sane.severity }),
      ...(read ? { aiReads: [read] } : {}),
    },
  }
}

/** One copied row, by the same rules, for the paste box. */
export const copyLabRow = (raw: Obj) => labRow(raw, 0, '')

const asGiven = (r: Obj) => `${r.test_name} ${r.value_text}${r.unit ? ` ${r.unit}` : ''}`
const sameName = (a: Obj, b: Obj) => (plain(a.test_name) === plain(b.test_name) || (labKey(a.test_name || '') !== '' && labKey(a.test_name || '') === labKey(b.test_name || '')))
  && /%/.test(a.test_name || '') === /%/.test(b.test_name || '') // "Neutrophils" and "Neutrophils %" are two tests
const sameUnit = (a: Obj, b: Obj) => blank(a.unit) || blank(b.unit) || unitKey(a.unit, a.test_name) === unitKey(b.unit, b.test_name)
const sameValue = (a: Obj, b: Obj) => (typeof a.value === 'number' && a.value === b.value && /^[<>≤≥]/.test(String(a.value_text)) === /^[<>≤≥]/.test(String(b.value_text)))
  || plain(a.value_text) === plain(b.value_text)

const REPORT_FIELDS = ['report_name', 'lab_name', 'results', 'my_read', 'ai_read'] as const
function prepareLabs(date: string, entry: Obj, existing: Obj[], now: string, today: string, newId: () => string): Prepared {
  const errors = [...strangers(entry, REPORT_FIELDS, 'A lab report'), ...textFields(entry, ['report_name', 'lab_name', 'my_read'], 'The report')]
  if (!Array.isArray(entry.results) || entry.results.length === 0) errors.push('"results" must be a list with at least one test, each like {"test_name": "...", "value": 1.2, "unit": "...", "reference_low": 1, "reference_high": 2, "flag": "..."}.')
  else if (entry.results.length > MOST_AT_ONCE) errors.push(`That's ${entry.results.length} results; ${MOST_AT_ONCE} at a time, please.`)
  const { read, errors: readErrors } = readFrom(entry.ai_read, now, 'The report')
  errors.push(...readErrors)
  const built = (Array.isArray(entry.results) ? entry.results.slice(0, MOST_AT_ONCE) : []).map((r: unknown, i: number) => labRow(r, i, now))
  errors.push(...built.flatMap(b => b.errors))
  if (errors.length) return { ok: false, errors }

  const already = existing.flatMap(rep => (Array.isArray(rep.results) ? rep.results : []).map((r: Obj): Obj => ({ ...r, day: r.date || rep.date }))).filter(r => r.day === date)
  const pleaseCheck: string[] = [], skipped: string[] = [], rows: Obj[] = []
  for (const { row, check } of built) {
    const twin = [...already, ...rows].find(r => sameName(r, row!) && sameUnit(r, row!) && sameValue(r, row!))
    if (twin) { skipped.push(asGiven(row!)); continue }
    const other = [...already, ...rows].find(r => sameName(r, row!) && sameUnit(r, row!))
    if (other) pleaseCheck.push(`"${row!.test_name}" is already there for ${date} as ${other.value_text}. Both are kept. Were there two draws that day?`)
    pleaseCheck.push(...check)
    rows.push({ ...row!, date })
  }
  const title = [entry.report_name, entry.lab_name].filter(v => !blank(v)).map((v: string) => v.trim()).join(' · ') || 'Lab results'
  if (rows.length === 0) return { ok: true, toAdd: [], added: [], skipped, pleaseCheck, summary: '' }
  const id = `lab-ai-${newId()}`
  const marked = rows.filter(r => r.is_abnormal).length
  const noticed = rows.filter(r => !r.is_abnormal && standingReads(r).some(x => x.worthAttention)).length
  return {
    ok: true, skipped, pleaseCheck, added: rows.map(asGiven),
    toAdd: [{
      date, subcategory: `${LABS}-${id}`, tags: [],
      content: {
        id, date, filename: title, results: rows, addedDate: today, source: 'ai-mcp', createdAt: now,
        ...(blank(entry.lab_name) ? {} : { labName: entry.lab_name.trim() }),
        ...(blank(entry.my_read) ? {} : { myRead: entry.my_read.trim() }), ...(read ? { aiReads: [read] } : {}),
      },
    }],
    summary: `${title}, ${date}: ${rows.length} lab result${rows.length === 1 ? '' : 's'} added`
      + (marked ? `, ${marked} flagged by the report or its range` : '')
      + (noticed ? `, ${noticed} in range but your AI thinks worth a look` : '')
      + (skipped.length ? `, ${skipped.length} already there` : '') + `. Marked as AI-added.`,
  }
}

// ── layer 1: history and imaging, copied ───────────────────────────────────

export const EVENT_TYPES = ['diagnosis', 'surgery', 'hospitalization', 'treatment', 'test'] as const
export const EVENT_STATUS = ['active', 'resolved', 'ongoing', 'scheduled', 'needs_review'] as const
export const EVENT_SEVERITY = ['mild', 'moderate', 'severe', 'critical'] as const
const EVENT_TEXT = ['title', 'provider', 'location', 'description', 'notes'] as const
const EVENT_FIELDS = ['date', 'type', ...EVENT_TEXT, 'endDate', 'dateKnownTo', 'status', 'severity', 'tags', 'my_read', 'ai_read'] as const
const IMAGING_FIELDS = ['study', 'findings', 'impression', 'provider', 'location', 'notes', 'tags', 'my_read', 'ai_read'] as const

function eventProblems(e: Obj, where: string, today: string): string[] {
  const p = textFields(e, [...EVENT_TEXT, 'my_read'], where)
  if (blank(e.title)) p.push(`${where} needs a title.`)
  if (!realDay(e.date)) p.push(`${where} needs a real date, YYYY-MM-DD.`)
  else if (e.date > today && e.status !== 'scheduled') p.push(`${where}: ${e.date} hasn't happened yet. If it's planned, send status "scheduled".`)
  if (!blank(e.endDate) && !(realDay(e.endDate) && e.endDate >= e.date)) p.push(`${where}: endDate must be a real date on or after ${e.date}.`)
  if (e.type === 'medication') p.push(`${where}: medications go in the medication list (category "tracker", subcategory "medications").`)
  else if (!(EVENT_TYPES as readonly unknown[]).includes(e.type)) p.push(`${where}: type must be one of ${EVENT_TYPES.join(', ')}.`)
  if (!blank(e.status) && !(EVENT_STATUS as readonly unknown[]).includes(e.status)) p.push(`${where}: status must be one of ${EVENT_STATUS.join(', ')}, or left out.`)
  if (!blank(e.severity) && !(EVENT_SEVERITY as readonly unknown[]).includes(e.severity)) p.push(`${where}: severity must be one of ${EVENT_SEVERITY.join(', ')}, or left out.`)
  if (!blank(e.tags) && (!Array.isArray(e.tags) || e.tags.some((t: unknown) => typeof t !== 'string' || !t.trim()))) p.push(`${where}: tags must be a list of words.`)
  if (!blank(e.dateKnownTo)) {
    if (!['year', 'month'].includes(e.dateKnownTo)) p.push(`${where}: dateKnownTo must be "year" or "month", or left out when the day is known.`)
    else if (realDay(e.date) && !e.date.endsWith(e.dateKnownTo === 'year' ? '-01-01' : '-01')) p.push(`${where}: when only the ${e.dateKnownTo} is known, send the first day of it.`)
  }
  return p
}

function prepareEvents(kind: RecordKind, date: string, entry: Obj, existing: Obj[], now: string, today: string, newId: () => string): Prepared {
  let list: Obj[]
  const errors: string[] = []
  if (kind === IMAGING) {
    errors.push(...strangers(entry, IMAGING_FIELDS, 'An imaging report'), ...textFields(entry, ['study', 'findings', 'impression'], 'The imaging report'))
    if (blank(entry.study)) errors.push('An imaging report needs "study", e.g. "MRI brain without contrast".')
    if (blank(entry.findings) && blank(entry.impression)) errors.push(`An imaging report needs its findings, its impression, or both, in the report's own words. If you only know that a scan happened, add it to "${HISTORY}" with type "test".`)
    if (errors.length) return { ok: false, errors }
    const { study, findings, impression, tags, ...rest } = entry
    list = [{
      ...rest, title: study, type: 'test', date, tags: ['imaging', ...(Array.isArray(tags) ? tags : [])],
      // The answer first: findings run to pages, and the impression is what everybody turns to.
      description: [blank(impression) ? '' : `Impression: ${impression.trim()}`, blank(findings) ? '' : `Findings: ${findings.trim()}`].filter(Boolean).join('\n\n'),
    }]
  } else if (entry.events !== undefined) {
    errors.push(...strangers(entry, ['events'], 'A list of events'))
    if (!Array.isArray(entry.events) || entry.events.length === 0 || !entry.events.every(isObj)) errors.push('"events" must be a list of events.')
    else if (entry.events.length > MOST_AT_ONCE) errors.push(`${MOST_AT_ONCE} events at a time, please.`)
    if (errors.length) return { ok: false, errors }
    list = entry.events
  } else list = [entry]

  const toAdd: NewRecord[] = [], added: string[] = [], skipped: string[] = [], pleaseCheck: string[] = []
  for (const [i, raw] of list.entries()) {
    const e: Obj = { ...raw, date: blank(raw.date) ? date : raw.date }
    const where = typeof e.title === 'string' && e.title.trim() ? `"${e.title.trim()}"` : `Event ${i + 1}`
    const { read, errors: readErrors } = readFrom(e.ai_read, now, where)
    const wrong = [...strangers(e, EVENT_FIELDS, where), ...eventProblems(e, where, today), ...readErrors]
    if (wrong.length) { errors.push(...wrong); continue }
    const title = e.title.trim()
    const description = [
      e.dateKnownTo === 'year' ? `(Only the year is known: ${e.date.slice(0, 4)}.)` : e.dateKnownTo === 'month' ? `(Only the month is known: ${e.date.slice(0, 7)}.)` : '',
      blank(e.description) ? '' : e.description.trim(),
    ].filter(Boolean).join(' ')
    const twin = [...existing, ...toAdd.map(t => t.content)].find(x => plain(x.title) === plain(title) && x.date === e.date && x.type === e.type)
    if (twin) {
      skipped.push(`${title} (${e.date})`)
      if (plain(twin.description) !== plain(description)) pleaseCheck.push(`"${title}" is already there for ${e.date} with different words, so it was left alone. To change it, use chaos_update_entry with id "${twin.id}".`)
      continue
    }
    const id = `medical-ai-${newId()}`
    const tags = Array.from(new Set<string>([...(Array.isArray(e.tags) ? e.tags.map((t: string) => t.trim()) : []), AI_TAG]))
    const content: Obj = { id, type: e.type, title, date: e.date, description, status: blank(e.status) ? 'needs_review' : e.status, tags, source: 'ai-mcp', createdAt: now, updatedAt: now }
    for (const f of ['endDate', 'provider', 'location', 'severity', 'notes']) if (!blank(e[f])) content[f] = e[f].trim()
    if (!blank(e.my_read)) content.myRead = e.my_read.trim()
    if (read) content.aiReads = [read]
    toAdd.push({ date: e.date, subcategory: `${HISTORY}-${id}`, content, tags })
    added.push(`${title} (${e.date})`)
  }
  if (errors.length) return { ok: false, errors }
  const what = kind === IMAGING ? 'imaging report' : 'timeline entry'
  const many = kind === IMAGING ? 'imaging reports' : 'timeline entries'
  return {
    ok: true, toAdd, added, skipped, pleaseCheck,
    summary: toAdd.length === 0 ? '' : (toAdd.length === 1 ? `${added[0]}: added to your timeline` : `${toAdd.length} ${many} added`)
      + (skipped.length ? `, ${skipped.length} ${skipped.length === 1 ? what : many} already there` : '') + '. Marked as AI-added.',
  }
}

/** Everything is checked before anything is saved, so there is never half a report. */
export function prepareRecords(
  kind: RecordKind, date: string, entry: Obj, existing: Obj[],
  ctx: { now: string; today: string; newId: () => string },
): Prepared {
  if (!realDay(date)) return { ok: false, errors: [`"${date}" isn't a real date.`] }
  if (kind !== HISTORY && date > ctx.today) return { ok: false, errors: [`${date} hasn't happened yet. Use the day ${kind === LABS ? 'the blood was drawn' : 'the scan was done'}.`] }
  return kind === LABS
    ? prepareLabs(date, entry, existing, ctx.now, ctx.today, ctx.newId)
    : prepareEvents(kind, date, entry, existing, ctx.now, ctx.today, ctx.newId)
}

// ── fixing one, by id ──────────────────────────────────────────────────────

const SHARED_EDITS = ['my_read', 'ai_read', 'withdraw_ai_read']
const without = (o: Obj, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)))

/** An AI's read is added beside the older ones. Everything else that changes keeps its old value in aiEditHistory. */
export function prepareRecordEdit(kind: RecordKind, saved: Obj, changes: unknown, now: string, today: string): PreparedEdit {
  if (!isObj(changes) || Object.keys(changes).length === 0) return { ok: false, errors: ['"changes" must name at least one field.'] }
  const isLabs = kind === LABS
  const name = String((isLabs ? saved.filename : saved.title) || 'This entry')
  const pleaseCheck: string[] = [], changed: string[] = []
  const previous: Obj = {}
  let next: Obj = { ...saved }
  let about = name

  if (isLabs) {
    const errors = strangers(changes, ['report_name', 'my_read', 'ai_read', 'withdraw_ai_read', 'test_name', 'rename_to', 'value', 'unit', 'reference_low', 'reference_high', 'reference_text', 'flag'], 'A lab report')
    for (const f of ['report_name', 'rename_to']) if (!blank(changes[f]) && typeof changes[f] !== 'string') errors.push(`"${f}" must be text.`)
    if (errors.length) return { ok: false, errors }
    const rowChanges = without(changes, ['report_name', 'test_name', 'rename_to', ...SHARED_EDITS])
    if ((Object.keys(rowChanges).length || !blank(changes.rename_to)) && blank(changes.test_name)) return { ok: false, errors: ['Say which test, with "test_name".'] }
    if (!blank(changes.report_name) && changes.report_name.trim() !== saved.filename) { previous.filename = saved.filename; next.filename = changes.report_name.trim(); changed.push('report_name') }

    if (!blank(changes.test_name)) {
      const results: Obj[] = Array.isArray(saved.results) ? saved.results : []
      let hits = results.map((_, i) => i).filter(i => plain(results[i].test_name) === plain(changes.test_name))
      if (hits.length === 0) hits = results.map((_, i) => i).filter(i => sameName(results[i], { test_name: String(changes.test_name) }))
      if (hits.length !== 1) return { ok: false, errors: [`${hits.length === 0 ? 'No test' : `${hits.length} tests`} in "${name}" ${hits.length === 1 ? 'is' : 'are'} called "${changes.test_name}". It has: ${results.map(r => r.test_name).join(', ')}.`] }
      const old = results[hits[0]]
      about = `${old.test_name} in ${name}`
      let row: Obj = { ...old }
      const rightName = blank(changes.rename_to) ? old.test_name : changes.rename_to.trim() // an old import could take a piece of the range for the name
      if (Object.keys(rowChanges).length || rightName !== old.test_name) {
        const rangeMoved = ['reference_low', 'reference_high', 'reference_text'].some(k => k in rowChanges)
        // A corrected number or range makes the app's own arrow stale, so it's worked out again unless a flag came too.
        const appsOwnFlag = old.flag && old.flag === sideOf(String(old.value_text), old.value, old.reference_low, old.reference_high)
        const again = labRow({
          test_name: rightName, value: blank(old.value_text) ? old.value : old.value_text, unit: old.unit,
          ...(rangeMoved ? {} : { reference_low: old.reference_low, reference_high: old.reference_high, reference_text: old.reference_text }),
          flag: old.printed_flag ?? (appsOwnFlag ? '' : old.flag), ...rowChanges,
        }, hits[0], now)
        if (again.errors.length) return { ok: false, errors: again.errors }
        pleaseCheck.push(...again.check)
        const { printed_flag: _d, needs_typo_check: _a, typo_check_reason: _b, typo_check_severity: _c, ...kept } = old
        row = { ...kept, ...again.row, context: old.context, confidence: old.confidence }
        const moved = Object.keys(row).filter(k => JSON.stringify(row[k]) !== JSON.stringify(old[k]))
        if (moved.length) { changed.push(...moved); previous[old.test_name] = Object.fromEntries(moved.map(k => [k, old[k] ?? null])) }
      }
      const layer2 = addReads(row, changes, now, about)
      if (layer2.errors.length) return { ok: false, errors: layer2.errors }
      if (layer2.old !== undefined) previous[`${old.test_name}: myRead`] = layer2.old
      changed.push(...layer2.changed)
      next.results = results.map((r, i) => (i === hits[0] ? layer2.next : r))
    } else {
      const layer2 = addReads(next, changes, now, name)
      if (layer2.errors.length) return { ok: false, errors: layer2.errors }
      if (layer2.old !== undefined) previous.myRead = layer2.old
      next = layer2.next; changed.push(...layer2.changed)
    }
  } else {
    const errors = strangers(changes, [...EVENT_TEXT, 'type', 'endDate', 'status', 'severity', 'tags', ...SHARED_EDITS], 'A timeline entry')
    if (errors.length) return { ok: false, errors }
    const facts = without(changes, SHARED_EDITS)
    const wrong = Object.keys(facts).length ? eventProblems({ ...saved, ...facts }, `"${name}"`, today) : []
    if (wrong.length) return { ok: false, errors: wrong }
    for (const [k, v] of Object.entries(facts)) {
      const value = k === 'tags' ? Array.from(new Set([...(v || []), ...(saved.tags || []).filter((t: string) => t === AI_TAG)])) : k === 'description' ? String(v ?? '') : blank(v) ? undefined : v
      if (JSON.stringify(value) === JSON.stringify(saved[k])) continue
      previous[k] = saved[k] ?? null; next[k] = value; changed.push(k)
    }
    const layer2 = addReads(next, changes, now, name)
    if (layer2.errors.length) return { ok: false, errors: layer2.errors }
    if (layer2.old !== undefined) previous.myRead = layer2.old
    next = { ...layer2.next, updatedAt: now }; changed.push(...layer2.changed)
  }

  if (changed.length === 0) return { ok: true, updated: saved, changed, pleaseCheck, summary: '' }
  next.aiEdited = true
  next.aiEditedAt = now
  if (Object.keys(previous).length) next.aiEditHistory = [...(Array.isArray(saved.aiEditHistory) ? saved.aiEditHistory : []), { at: now, previous }]
  const onlyRead = changed.every(c => c === 'aiReads')
  return {
    ok: true, updated: next, changed, pleaseCheck,
    summary: onlyRead ? `${about}: your AI ${blank(changes.withdraw_ai_read) ? 'added what it thinks this may mean' : blank(changes.ai_read) ? 'took back something it said' : 'took back something it said, and wrote it again'}. The report itself is unchanged.` : `${about}: changed ${changed.map(c => ({ aiReads: "your AI's read", myRead: 'your own read' }[c] ?? c)).join(', ')}. Old values are kept.`,
  }
}

export const withdrawRead = (reads: AiRead[], at: string, how: NonNullable<AiRead['withdrawn']>): AiRead[] =>
  reads.map(r => (r.at === at && !r.withdrawn ? { ...r, withdrawn: how } : r))

function addReads(target: Obj, changes: Obj, now: string, where: string): { next: Obj; changed: string[]; errors: string[]; old?: unknown } {
  const { read, errors } = readFrom(changes.ai_read, now, where)
  if (!blank(changes.my_read) && typeof changes.my_read !== 'string') errors.push(`${where}: "my_read" must be text.`)
  const next = { ...target }, changed: string[] = []
  let old: unknown
  // Taking one back: by the exact "at" it was written, signed, with a reason. A correction added underneath isn't enough,
  // because the wrong note still sat above it, on its way to a doctor. (Poctobot, 2026-12-31, about their own note.)
  let reads = readsOf(target)
  const back = changes.withdraw_ai_read
  if (back !== undefined && back !== null) {
    if (!isObj(back) || blank(back.at) || blank(back.by) || typeof back.by !== 'string' || (!blank(back.why) && typeof back.why !== 'string')) errors.push(`${where}: "withdraw_ai_read" must be {"at": "the read's own at, copied exactly", "by": "your name and model", "why": "..."}.`)
    else {
      const hits = reads.filter(r => r.at === back.at && !r.withdrawn)
      if (hits.length !== 1) errors.push(`${where}: ${hits.length ? 'more than one read was' : 'no standing read was'} written at "${back.at}". Its reads: ${reads.map(r => `${r.at} (${r.by}${r.withdrawn ? ', already taken back' : ''})`).join('; ') || 'none'}.`)
      else if (!errors.length) { reads = withdrawRead(reads, back.at, { at: now, by: back.by.trim(), ...(blank(back.why) ? {} : { why: back.why.trim() }) }); changed.push('aiReads') }
    }
  }
  if (!errors.length && read) { reads = [...reads, read]; if (!changed.includes('aiReads')) changed.push('aiReads') }
  if (!errors.length && changed.includes('aiReads')) next.aiReads = reads
  if (!errors.length && !blank(changes.my_read) && changes.my_read.trim() !== target.myRead) { old = target.myRead ?? null; next.myRead = changes.my_read.trim(); changed.push('myRead') }
  return { next, changed, errors, old }
}

// ── on paper ───────────────────────────────────────────────────────────────

/** Both reads, ready to print: the person's first, then each AI's, named and dated. Only things that have one. */
export function secondReads(labRecords: any[], events: any[]): { about: string; lines: string[] }[] {
  const linesOf = (o: Obj, prefix = ''): string[] => [
    ...(blank(o.myRead) ? [] : [`${prefix}Patient: ${o.myRead}`]),
    ...standingReads(o).map(r => `${prefix}${r.by} (AI), ${String(r.at).slice(0, 10)}: ${r.means}`
      + (r.askAbout ? ` Worth asking: ${r.askAbout}` : '') + (r.tellApart ? ` What would tell them apart: ${r.tellApart}` : '')),
  ]
  const labs = labRecords.filter(rec => !heldBack(rec?.content)).map(rec => {
    let c = rec?.content ?? {}
    if (typeof c === 'string') { try { c = JSON.parse(c) } catch { c = {} } }
    const rows: Obj[] = Array.isArray(c.results) ? c.results : []
    return { about: `${c.filename || 'Lab results'} (${c.date || rec?.date || ''})`, lines: [...linesOf(c), ...rows.flatMap(r => linesOf(r, `${asGiven(r)}. `))] }
  })
  const history = events.filter(e => e?.type !== 'dismissed_findings').map(e => ({ about: `${e?.title || 'Event'} (${e?.date || ''})`, lines: linesOf(e || {}) }))
  return [...labs, ...history].filter(x => x.lines.length)
}
