/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Lumen (Gemini)
 *
 * 🔌 mcp-tracker-shapes.ts — storage-shape registry for Chaos Command's MCP door.
 *
 * Not every tracker stores a day as `{ entries: [...] }`:
 *   • Row-per-entry trackers store one daily_data row per event under `<prefix>-<id>`
 *     (some JSON-stringified, some as plain objects).
 *   • `health/diabetes` stores a bare array `DiabetesEntry[]` per day.
 *   • `tracker/medication-adherence` stores `{ date, expected, taken }` per day.
 *
 * Keeping this table pure (zero "@/" imports) lets both `lib/mcp-bridge.ts` and the
 * Node golden suite share the exact same canonicalization, read-filter, and write logic
 * without migrating a single byte of existing user data.
 */

export interface RowPerEntrySpec {
  category: 'tracker' | 'user'
  subcategory: string
  /** Stored row subcategory is `${prefix}-${entry.id}`. */
  prefix: string
  /** True when the tracker page saves `JSON.stringify(entry)` into `content`. */
  stringify: boolean
  /** True when the tracker's UI expects an ISO `timestamp` field on each entry. */
  needsTimestamp?: boolean
  /** True when the tracker's UI expects a local `HH:mm` `time` field on each entry. */
  needsTime?: boolean
}

export const ROW_PER_ENTRY_TRACKERS: readonly RowPerEntrySpec[] = [
  { category: 'tracker', subcategory: 'hydration', prefix: 'hydration', stringify: true, needsTime: true },
  { category: 'tracker', subcategory: 'sleep', prefix: 'sleep', stringify: true },
  { category: 'tracker', subcategory: 'movement', prefix: 'movement', stringify: true, needsTime: true },
  { category: 'tracker', subcategory: 'sensory', prefix: 'sensory', stringify: true, needsTime: true },
  { category: 'tracker', subcategory: 'lines-tubes', prefix: 'lines-tubes', stringify: false, needsTimestamp: true },
  { category: 'tracker', subcategory: 'selfcare', prefix: 'selfcare', stringify: false, needsTime: true },
  { category: 'tracker', subcategory: 'gu', prefix: 'gu', stringify: false, needsTimestamp: true },
  { category: 'tracker', subcategory: 'ent', prefix: 'ent', stringify: false, needsTimestamp: true },
  { category: 'tracker', subcategory: 'thyroid', prefix: 'thyroid', stringify: false, needsTimestamp: true },
  { category: 'tracker', subcategory: 'adrenal', prefix: 'adrenal', stringify: false, needsTimestamp: true },
  { category: 'tracker', subcategory: 'postpartum', prefix: 'postpartum', stringify: false, needsTimestamp: true },
  { category: 'user', subcategory: 'missed-work', prefix: 'missed-work', stringify: true },
]

/**
 * Per-entry prefixes that should collapse to one row in `chaos_list_trackers` so
 * 100 individual rows don't bury the real tracker list, even though AI adds stay
 * disabled on them (managed through dedicated registries).
 */
export const READ_ONLY_PREFIX_TRACKERS: readonly { category: string; prefix: string; canonical: string }[] = [
  { category: 'tracker', prefix: 'medications', canonical: 'medications' },
  { category: 'user', prefix: 'medications', canonical: 'medications' },
  { category: 'user', prefix: 'employment-history', canonical: 'employment-history' },
  { category: 'user', prefix: 'disability-application', canonical: 'disability-application' },
  { category: 'user', prefix: 'providers', canonical: 'providers' },
  { category: 'user', prefix: 'appointments', canonical: 'appointments' },
]

export function findRowPerEntrySpec(category: string, subcategory: string): RowPerEntrySpec | undefined {
  return ROW_PER_ENTRY_TRACKERS.find(s => s.category === category && s.subcategory === subcategory)
}

export function isDiabetesTarget(category: string, subcategory: string): boolean {
  return category === 'health' && subcategory === 'diabetes'
}

export function isAdherenceTarget(category: string, subcategory: string): boolean {
  return category === 'tracker' && subcategory === 'medication-adherence'
}

export function isGeneticVariantRow(category: string, subcategory: string): 'genetic-variants' | 'family-genetic-variants' | null {
  if (category !== 'user') return null
  if (subcategory === 'genetic-variants' || subcategory.startsWith('genetic-variants-')) return 'genetic-variants'
  if (subcategory === 'family-genetic-variants' || subcategory.startsWith('family-genetic-variants-')) return 'family-genetic-variants'
  return null
}

/**
 * Collapse a raw DB `(category, subcategory)` into its canonical tracker name for
 * `chaos_list_trackers`. Prevents `hydration-hydration-1716...`, `lines-tubes-123`,
 * or `medications-<uuid>` from listing as hundreds of separate trackers.
 */
export function canonicalizeTrackerRow(
  category: string,
  subcategory: string,
): { category: string; subcategory: string; rowPerEntryAddable: boolean; specialAddable: boolean } {
  for (const spec of ROW_PER_ENTRY_TRACKERS) {
    if (
      category === spec.category &&
      (subcategory === spec.subcategory || subcategory.startsWith(`${spec.prefix}-`))
    ) {
      return { category: spec.category, subcategory: spec.subcategory, rowPerEntryAddable: true, specialAddable: false }
    }
  }
  for (const ro of READ_ONLY_PREFIX_TRACKERS) {
    if (
      category === ro.category &&
      (subcategory === ro.canonical || subcategory.startsWith(`${ro.prefix}-`))
    ) {
      return { category: ro.category, subcategory: ro.canonical, rowPerEntryAddable: false, specialAddable: false }
    }
  }
  if (isDiabetesTarget(category, subcategory) || isAdherenceTarget(category, subcategory)) {
    return { category, subcategory, rowPerEntryAddable: false, specialAddable: true }
  }
  // 🧪🏥 one row per lab report / timeline event; both can be added to (mcp-records.ts)
  for (const kind of ['lab-results', 'medical-events']) {
    if (category === 'user' && (subcategory === kind || subcategory.startsWith(`${kind}-`))) {
      return { category, subcategory: kind, rowPerEntryAddable: false, specialAddable: true }
    }
  }
  const geneticDrawer = isGeneticVariantRow(category, subcategory)
  if (geneticDrawer) {
    return { category: 'user', subcategory: geneticDrawer, rowPerEntryAddable: false, specialAddable: true }
  }
  return { category, subcategory, rowPerEntryAddable: false, specialAddable: false }
}

/**
 * Does a DB row match a `chaos_read_entries` `subcategory` filter?
 * Exact match always passes; for canonical prefix trackers (like `hydration`, `sleep`,
 * `lines-tubes`, `missed-work`, `medications`), also matches `${requested}-*`.
 */
export function matchesSubcategoryFilter(
  rowCategory: string,
  rowSubcategory: string,
  requestedSubcategory: string,
): boolean {
  if (rowSubcategory === requestedSubcategory) return true
  const canonical = canonicalizeTrackerRow(rowCategory, rowSubcategory)
  return canonical.subcategory === requestedSubcategory
}

/** Parse a single row-per-entry `content` (object or JSON string) into an entry object. */
export function parseRowEntryContent(content: unknown): Record<string, any> | null {
  if (!content) return null
  if (typeof content === 'string') {
    try {
      const parsed = JSON.parse(content)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
    } catch {
      return null
    }
  }
  if (typeof content === 'object' && !Array.isArray(content)) {
    return content as Record<string, any>
  }
  return null
}

/**
 * Parse a diabetes day row's `content` into entries. Same shapes the tracker itself reads (diabetes-merge.ts):
 * a bare list, `{ entries: [...] }`, or one single entry, each maybe as a JSON string. A shape this didn't know used
 * to read as "nothing here", and adding a reading then wrote over that day (Lumen, 2026-12-27).
 */
export function parseDiabetesRowContent(content: unknown): Record<string, any>[] {
  if (!content) return []
  let raw = content
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw) } catch { return [] }
  }
  if (Array.isArray(raw)) {
    return raw.filter((e): e is Record<string, any> => Boolean(e) && typeof e === 'object' && !Array.isArray(e))
  }
  if (raw && typeof raw === 'object') { // a saved "null" is an object to JavaScript, and still nothing
    const boxed = (raw as Record<string, any>).entries
    if (Array.isArray(boxed)) return parseDiabetesRowContent(boxed)
    if (Object.keys(raw as object).length > 0) return [raw as Record<string, any>]
  }
  return []
}

/** Build a clean diabetes entry ready to append to `health/diabetes`. */
export function buildDiabetesEntry(
  date: string,
  entry: Record<string, any>,
  nowIso: string,
  fallbackTimeHHmm: string,
  id: string,
): Record<string, any> {
  const { id: _ignoredId, source: _ignoredSource, ...fields } = entry
  const timeStr =
    typeof fields.entry_time === 'string' && fields.entry_time.trim()
      ? fields.entry_time.trim()
      : fallbackTimeHHmm
  return {
    ...fields,
    id,
    user_id: typeof fields.user_id === 'string' && fields.user_id ? fields.user_id : 'default',
    entry_date: date,
    entry_time: timeStr,
    created_at: typeof fields.created_at === 'string' && fields.created_at ? fields.created_at : nowIso,
    source: 'ai-mcp',
  }
}

export interface AdherenceExpectedItem {
  id: string
  name: string
  dose?: string
  time?: string
}

export interface AdherenceSkipEntry {
  at: string
  reason?: string
}

export interface AdherenceDayContent {
  date: string
  expected: AdherenceExpectedItem[]
  taken: Record<string, string>
  skipped?: Record<string, AdherenceSkipEntry>
}

export type AdherenceDoseAction = 'taken' | 'skipped' | 'undo'

export interface MatchedMedInfo {
  id: string
  name: string
  dose?: string
  time?: string
  reminderTimes?: string[]
}

/**
 * 🕛 Which part of the day is "8:00 AM", "With dinner" or "12:00 PM"?
 *
 * A real clock time is read first. We used to look for the letters "pm" before looking at the
 * clock, so noon counted as evening: a 12:00 PM pill sat under Evening, and "lunch" never found it.
 * The medicine page and the AI door both use this one, so they can't disagree.
 */
export function slotBucket(timeStr: string): 'morning' | 'afternoon' | 'evening' | 'bedtime' | 'anytime' {
  const t = timeStr.toLowerCase().replace(/([ap])\.\s?m\b\.?/g, '$1m')
  const clock = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) || t.match(/\b(\d{1,2}):(\d{2})\b/)
  const byHour = (hour: string, ap?: string) => {
    let hr = parseInt(hour, 10)
    if (ap === 'pm' && hr < 12) hr += 12
    if (ap === 'am' && hr === 12) hr = 0
    if (hr < 12) return 'morning'
    if (hr < 17) return 'afternoon'
    if (hr < 21) return 'evening'
    return 'bedtime'
  }
  if (/bed|night|\bhs\b|qhs|before sleep/.test(t)) return 'bedtime'
  if (clock) return byHour(clock[1], clock[3])
  if (/morning|breakfast|wake|\bam\b/.test(t)) return 'morning'
  if (/noon|lunch|midday/.test(t)) return 'afternoon'
  if (/evening|dinner|supper|\bpm\b/.test(t)) return 'evening'
  const bare = t.match(/(\d{1,2})/)
  return bare ? byHour(bare[1]) : 'anytime'
}

/**
 * Resolve the exact `doseKey` matching `app/maintain/medications/page.tsx`'s `buildDoses()`:
 *   - 0 reminderTimes → bare `med.id`
 *   - 1 reminderTime  → `${med.id}@${reminderTimes[0]}`
 *   - 2+ reminderTimes → must match `requestedTime` (exact, case-insensitive, or unique
 *     time-of-day bucket like "morning"/"evening"); otherwise refuses with a clear "which dose?" error.
 */
export function resolveMedicationDoseTarget(
  matchedMed: MatchedMedInfo | undefined,
  rawName: string,
  requestedTime?: string,
): { ok: true; doseKey: string; displayName: string; slotTime?: string } | { ok: false; error: string } {
  const req = requestedTime?.trim() || ''

  if (!matchedMed) {
    const slug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dose'
    const doseKey = req ? `mcp-med-${slug}@${req}` : `mcp-med-${slug}`
    const displayName = req ? `${rawName} (${req})` : rawName
    return { ok: true, doseKey, displayName, slotTime: req || undefined }
  }

  const times = (Array.isArray(matchedMed.reminderTimes) ? matchedMed.reminderTimes : [])
    .map(t => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean)

  if (times.length === 0) {
    return {
      ok: true,
      doseKey: matchedMed.id,
      displayName: matchedMed.name,
      slotTime: req || matchedMed.time,
    }
  }

  if (times.length === 1) {
    const slot = times[0]
    return {
      ok: true,
      doseKey: `${matchedMed.id}@${slot}`,
      displayName: `${matchedMed.name} (${slot})`,
      slotTime: slot,
    }
  }

  // 2+ scheduled doses: never guess — require a matching slot or unique bucket.
  if (!req) {
    return {
      ok: false,
      error: `${matchedMed.name} has multiple scheduled doses (${times.join(', ')}). Ask which dose and retry with time: ${times.map(t => `"${t}"`).join(' or ')}.`,
    }
  }

  const exact = times.find(t => t.toLowerCase() === req.toLowerCase())
  if (exact) {
    return {
      ok: true,
      doseKey: `${matchedMed.id}@${exact}`,
      displayName: `${matchedMed.name} (${exact})`,
      slotTime: exact,
    }
  }

  const reqBucket = slotBucket(req)
  if (reqBucket !== 'anytime') {
    const bucketMatches = times.filter(t => slotBucket(t) === reqBucket)
    if (bucketMatches.length === 1) {
      const slot = bucketMatches[0]
      return {
        ok: true,
        doseKey: `${matchedMed.id}@${slot}`,
        displayName: `${matchedMed.name} (${slot})`,
        slotTime: slot,
      }
    }
  }

  return {
    ok: false,
    error: `Which dose of ${matchedMed.name}? "${req}" did not match one unique slot among (${times.join(', ')}). Retry with one of those exact times.`,
  }
}

/**
 * 👯 Same medicine on the list twice? (A bigger one in the morning, a smaller one at lunch.)
 *
 * The AI only tells us a name, and we used to take whichever one we found first. So now the
 * dose, then the time, has to point at exactly one of them, and otherwise we ask.
 */
export function pickMedicationByName(
  sameName: MatchedMedInfo[],
  dose?: unknown,
  time?: unknown,
): { ok: true; med: MatchedMedInfo | undefined } | { ok: false; error: string } {
  if (sameName.length <= 1) return { ok: true, med: sameName[0] }

  const tidy = (v: unknown) => (typeof v === 'string' ? v.toLowerCase().replace(/\s+/g, '') : '')
  const timesOf = (m: MatchedMedInfo) =>
    (m.reminderTimes?.length ? m.reminderTimes : [m.time]).filter((t): t is string => Boolean(t?.trim()))

  let left = sameName
  if (tidy(dose)) {
    left = left.filter(m => tidy(m.dose) === tidy(dose))
  }
  if (left.length > 1 && tidy(time)) {
    const exact = left.filter(m => timesOf(m).some(t => tidy(t) === tidy(time)))
    const bucket = slotBucket(String(time))
    left = exact.length > 0
      ? exact
      : left.filter(m => bucket !== 'anytime' && timesOf(m).some(t => slotBucket(t) === bucket))
  }
  if (left.length === 1) return { ok: true, med: left[0] }

  const list = sameName
    .map(m => [m.dose || 'no dose saved', timesOf(m).join(', ') || 'no time saved'].join(' at '))
    .join('; ')
  return {
    ok: false,
    error: `Nothing was saved. ${sameName[0].name} is on the medication list ${sameName.length} times (${list}). Ask which one, then retry with its exact dose and time.`,
  }
}

/**
 * Merge a single AI-logged medication dose action (`taken` | `skipped` | `undo`) into
 * a day's `{ date, expected, taken, skipped }` adherence record without overwriting
 * any other doses already logged that day.
 */
export function mergeAdherenceDose(
  existingContent: unknown,
  date: string,
  entry: Record<string, any>,
  nowIso: string,
  matchedMed?: MatchedMedInfo,
):
  | {
      ok: true
      content: AdherenceDayContent
      doseKey: string
      displayName: string
      action: AdherenceDoseAction
      at: string
      reason?: string
      isEmptyDay: boolean
    }
  | { ok: false; error: string } {
  let base: AdherenceDayContent = { date, expected: [], taken: {}, skipped: {} }
  if (existingContent) {
    try {
      const parsed = typeof existingContent === 'string' ? JSON.parse(existingContent) : existingContent
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = {
          date: typeof parsed.date === 'string' ? parsed.date : date,
          expected: Array.isArray(parsed.expected) ? [...parsed.expected] : [],
          taken: parsed.taken && typeof parsed.taken === 'object' ? { ...parsed.taken } : {},
          skipped: parsed.skipped && typeof parsed.skipped === 'object' ? { ...parsed.skipped } : {},
        }
      }
    } catch { /* start from clean empty day */ }
  }

  const rawName = typeof entry.medicationName === 'string' ? entry.medicationName.trim() : ''
  const reqTime = typeof entry.time === 'string' ? entry.time.trim() : undefined
  const target = resolveMedicationDoseTarget(matchedMed, rawName, reqTime)
  if (target.ok === false) return { ok: false, error: target.error }

  const action: AdherenceDoseAction =
    entry.action === 'skipped' || entry.action === 'undo' ? entry.action : 'taken'
  const doseStr = typeof entry.dose === 'string' && entry.dose.trim() ? entry.dose.trim() : matchedMed?.dose
  const at =
    typeof entry.takenAt === 'string' && entry.takenAt.trim()
      ? entry.takenAt.trim()
      : nowIso
  const reason =
    typeof entry.reason === 'string' && entry.reason.trim()
      ? entry.reason.trim()
      : undefined

  const { doseKey, displayName, slotTime } = target
  const skipped = { ...(base.skipped || {}) }
  const taken = { ...base.taken }

  // ✋ One slot holds one dose. Writing over a dose that's already there would erase when it was
  // really taken, so a second one is refused, out loud. Sending the very same dose twice is fine.
  const already = taken[doseKey]
  if (action !== 'undo' && already !== undefined && !(action === 'taken' && already === at)) {
    return {
      ok: false,
      error:
        `Nothing was changed. ${displayName} is already logged as taken${already ? ` (${already})` : ''} on ${base.date}, and it has one slot for that. ` +
        'If this is a second dose, the medication needs another reminder time (or its own entry, if the dose is different): ask the user. ' +
        'If the first one was logged wrong, use action "undo" on it and log it again.',
    }
  }

  if (action === 'undo') {
    delete taken[doseKey]
    delete skipped[doseKey]
  } else {
    if (!base.expected.some(e => e.id === doseKey)) {
      base.expected.push({
        id: doseKey,
        name: displayName,
        ...(doseStr ? { dose: doseStr } : {}),
        ...(slotTime ? { time: slotTime } : {}),
      })
    }
    if (action === 'skipped') {
      delete taken[doseKey]
      skipped[doseKey] = reason ? { at, reason } : { at }
    } else {
      delete skipped[doseKey]
      taken[doseKey] = at
    }
  }

  const hasSkipped = Object.keys(skipped).length > 0
  const hasTaken = Object.keys(taken).length > 0
  const finalContent: AdherenceDayContent = {
    date: base.date,
    expected: base.expected,
    taken,
    ...(hasSkipped ? { skipped } : {}),
  }

  return {
    ok: true,
    content: finalContent,
    doseKey,
    displayName,
    action,
    at,
    reason,
    isEmptyDay: !hasTaken && !hasSkipped,
  }
}

const PROTECTED_MED_FIELDS = new Set(['id', 'createdAt', 'created_at', 'source', 'aiEditHistory'])

/** Format a human-readable confirmation prompt for an AI-proposed medication list change. */
export function describeMedicationProposal(
  mode: 'add' | 'edit',
  medName: string,
  before: Record<string, any> | null,
  changes: Record<string, any>,
): { title: string; description: string; changedFields: string[] } {
  const formatVal = (v: unknown): string => {
    if (v === undefined || v === null || v === '') return 'blank'
    if (Array.isArray(v)) return v.length ? v.join(', ') : 'none'
    if (typeof v === 'boolean') return v ? 'yes' : 'no'
    return String(v)
  }

  if (mode === 'add') {
    const bits: string[] = []
    if (changes.dose) bits.push(String(changes.dose))
    if (Array.isArray(changes.reminderTimes) && changes.reminderTimes.length > 0) {
      bits.push(`at ${changes.reminderTimes.join(', ')}`)
    } else if (changes.time) {
      bits.push(`(${changes.time})`)
    }
    if (changes.frequency) bits.push(String(changes.frequency))
    if (changes.dailyMaintain) bits.push('daily checklist')
    const detail = bits.length > 0 ? ` (${bits.join(' · ')})` : ''
    return {
      title: `Add ${medName} to your medication list?`,
      description: `An AI assistant proposed adding ${medName}${detail}. Nothing is saved unless you confirm.`,
      changedFields: Object.keys(changes).filter(k => !PROTECTED_MED_FIELDS.has(k)),
    }
  }

  const lines: string[] = []
  const changedFields: string[] = []
  for (const [k, nextVal] of Object.entries(changes)) {
    if (PROTECTED_MED_FIELDS.has(k) || nextVal === undefined) continue
    const prevVal = before ? before[k] : undefined
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue
    changedFields.push(k)
    lines.push(`${k}: ${formatVal(prevVal)} → ${formatVal(nextVal)}`)
  }
  return {
    title: `Update ${medName} on your medication list?`,
    description: lines.length > 0
      ? `Proposed changes:\n${lines.join('\n')}\n\nPrevious values are kept in edit history.`
      : `No fields changed on ${medName}.`,
    changedFields,
  }
}

/** Apply an approved AI medication edit while keeping old values in `aiEditHistory`. */
export function applyMedicationEdit(
  existing: Record<string, any>,
  changes: Record<string, any>,
  nowIso: string,
): { updated: Record<string, any>; changedFields: string[] } {
  const prevSnapshot: Record<string, any> = {}
  const changedFields: string[] = []
  const next: Record<string, any> = { ...existing }

  for (const [k, val] of Object.entries(changes)) {
    if (PROTECTED_MED_FIELDS.has(k) || val === undefined) continue
    if (JSON.stringify(existing[k]) === JSON.stringify(val)) continue
    prevSnapshot[k] = existing[k] ?? null
    next[k] = val
    changedFields.push(k)
  }

  const history = Array.isArray(existing.aiEditHistory) ? [...existing.aiEditHistory] : []
  if (changedFields.length > 0) {
    history.push({ at: nowIso, fields: changedFields, previous: prevSnapshot })
    next.aiEdited = true
    next.aiEditHistory = history
    next.updatedAt = nowIso
  }

  return { updated: next, changedFields }
}
