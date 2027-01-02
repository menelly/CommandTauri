/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.5)
 *
 * 🔌 MCP BRIDGE — the webview half of Settings → AI Access.
 *
 * The Rust side (src-tauri/src/mcp.rs) owns the localhost door but can't see the
 * database: Dexie lives here, encrypted at rest, and only readable while the user is
 * unlocked. So every tool call arrives as a `chaos:mcp-request` event, gets answered
 * by `answerMcpRequest()` below, and goes back with `invoke('mcp_respond')`.
 *
 * Writes are DIRECT (Ren's call, 2026-10-10: "read + write directly"), and every one
 * is announced with a toast by the caller. An ADD is stamped `source: 'ai-mcp'`; an EDIT
 * (chaos_update_entry, 2026-12-10) is stamped `aiEdited: true` and keeps the old values
 * in `aiEditHistory`. There is no delete, on purpose.
 *
 * 🛡️ Hardened after a sister arm read every line (2026-10-10):
 *   • PER-PROFILE opt-in. The door is app-wide, but each PIN profile is a separate
 *     person; an AI connected by a parent must not reach a kid's profile.
 *   • A write checks the session is STILL the same unlocked profile right before it
 *     writes. Without that, an auto-lock mid-write would drop the entry, unencrypted,
 *     into the default no-profile database.
 *   • Writes run ONE AT A TIME (two parallel adds to one day used to lose one).
 *   • The app always makes the entry id. An AI told to "copy the shape" would copy the
 *     id too, and then deleting one would delete both.
 *   • Only trackers that already keep an `entries` list somewhere can be added to,
 *     so a typo'd tracker name can't invent a day record no page knows how to read.
 */

import { getDB, getCurrentTimestamp } from '@/lib/database/dexie-db'
import { hasSessionKey, getNamespaceId } from '@/lib/database/session-crypto'
import { getPref, setPref } from '@/lib/prefs'
import { isDemoSandbox } from '@/lib/pwa-mode'
import { format, parseISO, isValid } from 'date-fns'
import { checkEntryShape } from '@/lib/services/mcp-entry-shape'
import { checkAgainstGuide, fieldsThatMayBeLeftOut, GUIDES } from '@/lib/services/mcp-field-guide'
import { applyEntryEdit, NOT_EDITABLE_SUBCATEGORIES } from '@/lib/services/mcp-entry-edit'
import {
  canonicalizeTrackerRow,
  matchesSubcategoryFilter,
  findRowPerEntrySpec,
  isDiabetesTarget,
  isAdherenceTarget,
  parseRowEntryContent,
  parseDiabetesRowContent,
  buildDiabetesEntry,
  mergeAdherenceDose,
  pickMedicationByName,
  describeMedicationProposal,
  applyMedicationEdit,
  type MatchedMedInfo,
} from '@/lib/services/mcp-tracker-shapes'
import { MEDICATIONS_CHANGED_EVENT } from '@/lib/hooks/use-medication-tracker'
import {
  isGeneticVariantsTarget,
  scopeForGeneticTarget,
  drawerLabelFor,
  prepareGeneticVariantsWrite,
} from '@/lib/services/mcp-genetics'
import { ownHistoryLines } from '@/lib/services/lab-table'
import type { McpWriteNotice } from '@/lib/services/ai-notice-run'
import { isRecordKind, prepareRecordEdit, prepareRecords, storedUnder, LABS, IMAGING } from '@/lib/services/mcp-records'
import { MY_VARIANTS_SUBCATEGORY, FAMILY_VARIANTS_SUBCATEGORY, type GeneticVariantEntry } from '@/lib/genetics/variant-types'
import { isHomeButtonsRow } from '@/lib/widget/mailbox-row'

export interface McpRequest {
  id: number
  tool: string
  args: Record<string, any>
}

/** The per-profile switch. Lives in prefs, which are namespaced per PIN profile. */
export const MCP_PROFILE_PREF = 'chaos-mcp-profile-allowed'

/** 🎚️ How much this profile lets an AI do (Ren's ask, 2026-10-10: "read" and "read/write" right there). */
export type McpAccessLevel = 'off' | 'read' | 'readwrite'

export function getMcpAccessLevel(): McpAccessLevel {
  const v = getPref(MCP_PROFILE_PREF)
  if (v === 'read' || v === 'readwrite') return v
  if (v === 'true') return 'readwrite' // the first test build stored a plain on/off
  return 'off'
}

/** Tracker pages listen for this and reload, so an open page can't save a stale list over an AI's entry. */
export const MCP_DATA_CHANGED_EVENT = 'chaos:mcp-data-changed'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 🧪 Trackers that keep an entries list but may have NO days yet (brand new ones), so the
 * "must already keep an entries list somewhere" typo-guard below would refuse the very first
 * AI add. Each one here is a real page that reads `content.entries`. Add a tracker only
 * when its page exists.
 */
export const ENTRY_LIST_TRACKERS_WITHOUT_DATA_YET = ['urine-dipstick', 'seizure', 'weather'] as const
const MAX_RECORDS = 400

function isTombstoned(row: any): boolean {
  // 🔐 The Nightscout token is a key, not a log entry. For an AI helper that row doesn't exist.
  if (row?.subcategory === 'nightscout-settings') return true
  // 🔘 Same for the key to the Android home screen buttons.
  if (isHomeButtonsRow(row?.subcategory)) return true
  return Boolean(row?.metadata?.deleted_at)
}

/** Some older days store `entries` as a JSON string. Read both shapes. */
function entriesOf(content: any): any[] | null {
  if (!content || content.entries === undefined) return null
  let list = content.entries
  if (typeof list === 'string') {
    try { list = JSON.parse(list) } catch { return null }
  }
  return Array.isArray(list) ? list : null
}

/** Weather used to save a bare array `[entry, ...]` before CHA-857 standardized it to `{ entries }`.
 *  Accept that legacy shape ONLY for `tracker/weather` so existing days stay appendable via MCP. */
function entriesOfForTracker(content: any, category: string, subcategory: string): any[] | null {
  const std = entriesOf(content)
  if (std !== null) return std
  if (category === 'tracker' && subcategory === 'weather' && content) {
    let raw = content
    if (typeof raw === 'string') {
      try { raw = JSON.parse(raw) } catch { return null }
    }
    if (Array.isArray(raw)) return raw
  }
  return null
}

/** Is this profile unlocked AND opted in? Throws the message the AI should relay. */
function assertProfileReady(): { ns: string; level: McpAccessLevel } {
  const ns = getNamespaceId()
  if (!hasSessionKey() || !ns) {
    throw new Error('Chaos Command is locked. Ask the user to unlock it with their PIN, then try again.')
  }
  const level = getMcpAccessLevel()
  if (level === 'off') {
    throw new Error('AI Access is off for the profile that is logged in right now. The user can turn it on in Settings → AI Access.')
  }
  return { ns, level }
}

// ✍️ One write at a time, in arrival order.
let writeChain: Promise<unknown> = Promise.resolve()
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn)
  writeChain = run.catch(() => {})
  return run
}

/** 🧮 Answer one tool call. Throws a plain-English Error for anything the AI should relay or fix. */
export async function answerMcpRequest(
  req: McpRequest,
  onWrite?: (notice: McpWriteNotice) => void,
): Promise<any> {
  const args = req.args || {}
  const { ns, level } = assertProfileReady()
  // Pin THIS profile's database once, so nothing below can drift to another one.
  const database = getDB(ns)

  switch (req.tool) {
    // 📅 the user's own clock — dates in this app are LOCAL, never UTC
    case 'chaos_today': {
      const now = new Date()
      return {
        date: format(now, 'yyyy-MM-dd'),
        time: format(now, 'HH:mm'),
        weekday: format(now, 'EEEE'),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }
    }

    // 🗂️ what's in here at all
    case 'chaos_list_trackers': {
      const rows = (await database.daily_data.toArray()).filter(r => !isTombstoned(r))
      const groups = new Map<string, { category: string; subcategory: string; days: number; first_date: string; last_date: string; keeps_entry_list: boolean; _dates: Set<string> }>()
      for (const r of rows) {
        const canon = canonicalizeTrackerRow(r.category, r.subcategory)
        const key = `${canon.category}/${canon.subcategory}`
        const hasList =
          canon.rowPerEntryAddable ||
          canon.specialAddable ||
          entriesOfForTracker(r.content, r.category, r.subcategory) !== null
        const g = groups.get(key)
        if (!g) {
          groups.set(key, {
            category: canon.category,
            subcategory: canon.subcategory,
            days: 1,
            first_date: r.date,
            last_date: r.date,
            keeps_entry_list: hasList,
            _dates: new Set([r.date]),
          })
        } else {
          g._dates.add(r.date)
          g.days = g._dates.size
          if (r.date < g.first_date) g.first_date = r.date
          if (r.date > g.last_date) g.last_date = r.date
          if (hasList) g.keeps_entry_list = true
        }
      }
      const trackers = [...groups.values()]
        .map(({ _dates: _ignored, ...rest }) => rest)
        .sort((a, b) => b.last_date.localeCompare(a.last_date))
      return {
        tracker_count: trackers.length,
        note: 'chaos_add_entry works on trackers where keeps_entry_list is true (plus any tracker listed in field_guides, even before its first entry). field_guides says which fields each tracker understands.',
        trackers,
        field_guides: GUIDES,
      }
    }

    // 📖 read a date range
    case 'chaos_read_entries': {
      const { start_date, end_date, category, subcategory } = args
      if (!DATE_RE.test(start_date || '') || !DATE_RE.test(end_date || '')) {
        throw new Error('start_date and end_date must both be YYYY-MM-DD.')
      }
      if (start_date > end_date) throw new Error('start_date is after end_date.')
      let rows = await database.daily_data.where('date').between(start_date, end_date, true, true).toArray()
      rows = rows.filter(r => !isTombstoned(r))
      if (category) rows = rows.filter(r => r.category === category)
      if (subcategory) rows = rows.filter(r => matchesSubcategoryFilter(r.category, r.subcategory, subcategory))
      rows.sort((a, b) => a.date.localeCompare(b.date))
      const truncated = rows.length > MAX_RECORDS
      return {
        count: Math.min(rows.length, MAX_RECORDS),
        truncated,
        ...(truncated ? { note: `Only the first ${MAX_RECORDS} day-records are included; narrow the date range for the rest.` } : {}),
        records: rows.slice(0, MAX_RECORDS).map(r => ({
          date: r.date,
          category: r.category,
          subcategory: r.subcategory,
          content: r.content,
          tags: r.tags || [],
          updated_at: r.metadata?.updated_at,
        })),
      }
    }

    // ✍️ add one entry to a day's list
    case 'chaos_add_entry': {
      if (level !== 'readwrite') {
        throw new Error('This profile allows reading only, so nothing was added. The user can switch it to "Read & write" in Settings → AI Access.')
      }
      if (isDemoSandbox()) throw new Error('This is the demo build; it never saves anything.')
      const { date, subcategory, entry } = args
      const category: string = args.category || 'tracker'
      if (!DATE_RE.test(date || '')) throw new Error('date must be YYYY-MM-DD.')
      if (!subcategory || typeof subcategory !== 'string') throw new Error('subcategory is required, e.g. "bathroom".')
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('entry must be an object.')

      return serialized(async () => {
        if (category === 'tracker' && subcategory === 'diabetes') {
          throw new Error('Diabetes readings live under category "health", subcategory "diabetes". Retry with category: "health", subcategory: "diabetes".')
        }
        if (category === 'tracker' && subcategory === 'missed-work') {
          throw new Error('Missed work entries live under category "user", subcategory "missed-work". Retry with category: "user", subcategory: "missed-work".')
        }
        if (category === 'tracker' && (subcategory === MY_VARIANTS_SUBCATEGORY || subcategory === FAMILY_VARIANTS_SUBCATEGORY)) {
          throw new Error(`Known genetic variants live under category "user", subcategory "${subcategory}". Retry with category: "user", subcategory: "${subcategory}".`)
        }

        // 🧪🏥🩻 Lab reports, medical history and imaging (what the report says + what the AI thinks: mcp-records.ts)
        if (category === 'tracker' && isRecordKind('user', subcategory)) {
          throw new Error(`"${subcategory}" lives under category "user". Retry with category: "user", subcategory: "${subcategory}".`)
        }
        if (isRecordKind(category, subcategory)) {
          const page = storedUnder(subcategory)
          const existing = (await database.daily_data.where('category').equals('user').toArray())
            .filter(r => (r.subcategory === page || r.subcategory.startsWith(`${page}-`)) && !isTombstoned(r))
            .map(r => parseRowEntryContent(r.content))
            .filter((e): e is Record<string, any> => e !== null)
          const now = getCurrentTimestamp()
          const batch = Date.now()
          let n = 0
          const prepared = prepareRecords(subcategory, date, entry as Record<string, any>, existing, {
            now,
            today: format(new Date(), 'yyyy-MM-dd'),
            newId: () => `${batch}-${n++}-${Math.random().toString(36).slice(2, 7)}`,
          })
          if (prepared.ok === false) throw new Error(`Nothing was added to "${subcategory}". ${prepared.errors.join(' ')}`)
          const answer = {
            category: 'user',
            subcategory: page,
            added: prepared.added,
            already_there: prepared.skipped,
            // 🔎 Not a refusal: it IS saved. These are the places to look at the paper once more.
            please_check_against_the_report: prepared.pleaseCheck,
            // 📈 how each one sits against THIS person's own earlier results, whatever the lab's range says
            against_their_own_history: subcategory === LABS ? ownHistoryLines(prepared.toAdd.map(r => r.content), existing) : undefined,
          }
          if (prepared.toAdd.length === 0) return { saved: false, ...answer, message: 'All of it was already there, so nothing new was added.' }

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read before trying again.')
          }
          const rowIds: number[] = []
          await database.transaction('rw', database.daily_data, async () => {
            for (const row of prepared.toAdd) {
              rowIds.push(await database.daily_data.add({
                date: row.date,
                category: 'user',
                subcategory: row.subcategory,
                content: JSON.stringify(row.content),
                tags: row.tags,
                metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
              }) as number)
            }
          })
          const tellPages = () => {
            if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'user', subcategory: page } }))
          }
          // Undo takes back exactly the rows this call added.
          const undo = async () => {
            if (!hasSessionKey() || getNamespaceId() !== ns) throw new Error('Locked, or a different profile. Nothing was undone.')
            const undoNow = getCurrentTimestamp()
            await database.transaction('rw', database.daily_data, async () => {
              for (const rowId of rowIds) {
                const current = await database.daily_data.get(rowId)
                if (!current || current.metadata?.deleted_at) continue
                await database.daily_data.update(rowId, {
                  metadata: { ...current.metadata, created_at: current.metadata?.created_at || now, updated_at: undoNow, deleted_at: undoNow, version: (current.metadata?.version || 1) + 1 },
                })
              }
            })
            tellPages()
          }
          tellPages()
          onWrite?.({ date, subcategory, action: 'added', summary: prepared.summary, undo })
          return { saved: true, ...answer, entries: prepared.toAdd.map(r => r.content) }
        }

        // 1️⃣ One-row-per-entry trackers (hydration, sleep, movement, sensory, lines-tubes, gu, ent, thyroid, adrenal, postpartum, selfcare, user/missed-work)
        const rowSpec = findRowPerEntrySpec(category, subcategory)
        if (rowSpec) {
          const allCatRows = (await database.daily_data.where('category').equals(rowSpec.category).toArray())
            .filter(r => r.subcategory.startsWith(`${rowSpec.prefix}-`) && !isTombstoned(r))
          const existingEntries = allCatRows
            .map(r => parseRowEntryContent(r.content))
            .filter((e): e is Record<string, any> => e !== null)

          const shapeProblems = [
            ...checkEntryShape(entry as Record<string, any>, existingEntries, fieldsThatMayBeLeftOut(rowSpec.subcategory)),
            ...checkAgainstGuide(rowSpec.subcategory, entry as Record<string, any>),
          ]
          if (shapeProblems.length > 0) {
            throw new Error(`Nothing was added to "${subcategory}". ${shapeProblems.join(' ')}`)
          }

          const now = getCurrentTimestamp()
          const nowTime = format(new Date(), 'HH:mm')
          const { id: _ignoredId, source: _ignoredSource, ...fields } = entry as Record<string, any>
          const createdOk = typeof fields.createdAt === 'string' && isValid(parseISO(fields.createdAt))
          const entryId = `${rowSpec.prefix}-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          const saved: Record<string, any> = {
            ...fields,
            id: entryId,
            date,
            ...(rowSpec.needsTimestamp && !fields.timestamp ? { timestamp: now } : {}),
            ...(rowSpec.needsTime && !fields.time ? { time: nowTime } : {}),
            createdAt: createdOk ? fields.createdAt : now,
            updatedAt: now,
            source: 'ai-mcp',
          }
          const tags = Array.isArray(fields.tags) ? fields.tags.filter((t: unknown) => typeof t === 'string') : []

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read the day before trying again.')
          }

          await database.daily_data.add({
            date,
            category: rowSpec.category,
            subcategory: `${rowSpec.prefix}-${entryId}`,
            content: rowSpec.stringify ? JSON.stringify(saved) : saved,
            tags,
            metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
          })

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: rowSpec.category, subcategory: rowSpec.subcategory } }))
          }
          onWrite?.({ date, subcategory: rowSpec.subcategory })
          return { saved: true, date, category: rowSpec.category, subcategory: rowSpec.subcategory, entry: saved }
        }

        // 2️⃣ Diabetes (`health/diabetes`, bare array per day)
        if (isDiabetesTarget(category, subcategory)) {
          const guideProblems = checkAgainstGuide('diabetes', entry as Record<string, any>)
          if (guideProblems.length > 0) {
            throw new Error(`Nothing was added to "health/diabetes". ${guideProblems.join(' ')}`)
          }
          const dayRows = (await database.daily_data.where('date').equals(date).toArray())
            .filter(r => r.category === 'health' && r.subcategory === 'diabetes' && !isTombstoned(r))
          const existingMap = new Map<string, Record<string, any>>()
          for (const row of dayRows) {
            for (const item of parseDiabetesRowContent(row.content)) {
              const key = typeof item.id === 'string' && item.id ? item.id : `${existingMap.size}`
              existingMap.set(key, item)
            }
          }
          const now = getCurrentTimestamp()
          const nowTime = format(new Date(), 'HH:mm')
          const entryId = `diabetes-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          const saved = buildDiabetesEntry(date, entry as Record<string, any>, now, nowTime, entryId)
          const nextEntries = [...existingMap.values(), saved]

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read the day before trying again.')
          }

          const [keep, ...extra] = dayRows
          if (keep && keep.id != null) {
            await database.daily_data.update(keep.id, {
              content: nextEntries,
              metadata: {
                ...(keep.metadata || {}),
                created_at: keep.metadata?.created_at || now,
                updated_at: now,
                user_id: keep.metadata?.user_id || 'default',
                version: (keep.metadata?.version || 1) + 1,
              },
            })
            if (extra.length > 0) {
              await database.daily_data.bulkDelete(extra.map(r => r.id!).filter((id): id is number => id != null))
            }
          } else {
            await database.daily_data.add({
              date,
              category: 'health',
              subcategory: 'diabetes',
              content: nextEntries,
              tags: [],
              metadata: { created_at: now, updated_at: now, user_id: 'default', version: 1 },
            })
          }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'health', subcategory: 'diabetes' } }))
          }
          onWrite?.({ date, subcategory: 'diabetes' })
          return { saved: true, date, category: 'health', subcategory: 'diabetes', entry: saved, entries_that_day: nextEntries.length }
        }

        // 3️⃣ Medication adherence dose (`tracker/medication-adherence`, supports taken / skipped / undo)
        if (isAdherenceTarget(category, subcategory)) {
          const rawEntry = entry as Record<string, any>
          const guideProblems = checkAgainstGuide('medication-adherence', rawEntry)
          if (typeof rawEntry.medicationName !== 'string' || !rawEntry.medicationName.trim()) {
            guideProblems.unshift('"medicationName" is required (the name of the medication).')
          }
          if (guideProblems.length > 0) {
            throw new Error(`Nothing was added to "medication-adherence". ${guideProblems.join(' ')}`)
          }

          // Match against the user's active medication list so dose keys match Today's Medications exactly.
          const medQuery = rawEntry.medicationName.trim().toLowerCase()
          const allMedRows = (await database.daily_data.toArray())
            .filter(r => r.subcategory?.startsWith('medications-') && !isTombstoned(r))
          const sameName: MatchedMedInfo[] = []
          for (const mr of allMedRows) {
            const parsed = parseRowEntryContent(mr.content)
            if (!parsed || parsed.active === false) continue
            const brand = typeof parsed.brandName === 'string' ? parsed.brandName.trim() : ''
            const generic = typeof parsed.genericName === 'string' ? parsed.genericName.trim() : ''
            if (brand.toLowerCase() === medQuery || generic.toLowerCase() === medQuery) {
              sameName.push({
                id: parsed.id || mr.subcategory.replace(/^medications-/, ''),
                name: brand || generic,
                dose: typeof parsed.dose === 'string' ? parsed.dose : undefined,
                time: typeof parsed.time === 'string' ? parsed.time : undefined,
                reminderTimes: Array.isArray(parsed.reminderTimes)
                  ? parsed.reminderTimes.filter((t: unknown): t is string => typeof t === 'string' && Boolean(t.trim()))
                  : [],
              })
            }
          }
          const picked = pickMedicationByName(sameName, rawEntry.dose, rawEntry.time)
          if (picked.ok === false) throw new Error(picked.error)
          const matchedMed = picked.med

          const existingRow = (await database.daily_data.where('date').equals(date).toArray())
            .find(r => r.category === 'tracker' && r.subcategory === 'medication-adherence' && !isTombstoned(r))
          const now = getCurrentTimestamp()
          const merged = mergeAdherenceDose(existingRow?.content, date, rawEntry, now, matchedMed)
          if (merged.ok === false) {
            throw new Error(merged.error)
          }

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read the day before trying again.')
          }

          if (merged.isEmptyDay) {
            if (existingRow && existingRow.id != null) {
              await database.daily_data.delete(existingRow.id)
            }
          } else if (existingRow && existingRow.id != null) {
            await database.daily_data.update(existingRow.id, {
              content: merged.content,
              metadata: {
                ...(existingRow.metadata || {}),
                created_at: existingRow.metadata?.created_at || now,
                updated_at: now,
                user_id: existingRow.metadata?.user_id || 'default-user',
                version: (existingRow.metadata?.version || 1) + 1,
              },
            })
          } else {
            await database.daily_data.add({
              date,
              category: 'tracker',
              subcategory: 'medication-adherence',
              content: merged.content,
              tags: [],
              metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
            })
          }

          // Mirror to Today's Medications local prefs so the checklist reflects it immediately.
          try {
            setPref(`med-taken-${date}`, JSON.stringify(merged.content.taken))
            setPref(`med-skipped-${date}`, JSON.stringify(merged.content.skipped || {}))
          } catch { /* non-fatal */ }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'tracker', subcategory: 'medication-adherence' } }))
          }
          onWrite?.({ date, subcategory: 'medication-adherence' })
          return {
            saved: true,
            date,
            category: 'tracker',
            subcategory: 'medication-adherence',
            action: merged.action,
            dose_key: merged.doseKey,
            medication: merged.displayName,
            at: merged.at,
            ...(merged.reason ? { reason: merged.reason } : {}),
          }
        }

        // 4️⃣ Medication registry add (`tracker/medications`) — direct under Read & write, with visible summary + Undo.
        if (category === 'tracker' && subcategory === 'medications') {
          const rawEntry = entry as Record<string, any>
          const guideProblems = checkAgainstGuide('medications', rawEntry)
          const medName = String(rawEntry.brandName || rawEntry.genericName || '').trim()
          if (!medName) {
            guideProblems.unshift('At least "brandName" or "genericName" is required to add a medication.')
          }
          if (guideProblems.length > 0) {
            throw new Error(`Nothing was added to "medications". ${guideProblems.join(' ')}`)
          }

          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then try again.')
          }

          const now = getCurrentTimestamp()
          const { id: _ignoredId, source: _ignoredSource, ...fields } = rawEntry
          const medId = `med-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          const savedMed: Record<string, any> = {
            ...fields,
            id: medId,
            brandName: fields.brandName || medName,
            genericName: fields.genericName || '',
            active: fields.active !== false,
            dailyMaintain: Boolean(fields.dailyMaintain),
            // nobody said when it was started = no start date. This used to write down the day it was ADDED, so a
            // medicine taken for years claimed to have started today (found by poctobot, 2026-12-27)
            dateStarted: typeof fields.dateStarted === 'string' && fields.dateStarted ? fields.dateStarted : undefined,
            createdAt: now,
            updatedAt: now,
            source: 'ai-mcp',
          }

          const addedRowId = await database.daily_data.add({
            date,
            category: 'tracker',
            subcategory: `medications-${medId}`,
            content: savedMed,
            tags: ['medication'],
            metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
          })

          const doseLabel = savedMed.dose ? ` ${savedMed.dose}` : ''
          const summary = `Added ${medName}${doseLabel} to your medication list.`
          const undo = async () => {
            if (!hasSessionKey() || getNamespaceId() !== ns) return
            const undoNow = getCurrentTimestamp()
            await database.daily_data.update(addedRowId, {
              metadata: { created_at: now, updated_at: undoNow, deleted_at: undoNow, user_id: 'default-user', version: 2 },
            })
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new Event(MEDICATIONS_CHANGED_EVENT))
              window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'tracker', subcategory: 'medications' } }))
            }
          }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(MEDICATIONS_CHANGED_EVENT))
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'tracker', subcategory: 'medications' } }))
          }
          onWrite?.({ date, subcategory: 'medications', action: 'added', summary, undo })
          return {
            saved: true, date, category: 'tracker', subcategory: 'medications', medication: savedMed,
            ...(savedMed.dateStarted ? {} : { note: 'No start date was given, so none was saved. Ask the user if they want to add one; never guess it.' }),
          }
        }

        // 5️⃣ Known Genetic Variants (`user/genetic-variants` & `user/family-genetic-variants`) —
        // Read & write only, single OR batch (`{ variants: [...] }`), all-or-nothing validation,
        // skips & names duplicates already in that drawer, ONE visible notice + ONE targeted Undo.
        if (isGeneticVariantsTarget(category, subcategory)) {
          const targetScope = scopeForGeneticTarget(subcategory)
          const prefix = targetScope === 'family' ? FAMILY_VARIANTS_SUBCATEGORY : MY_VARIANTS_SUBCATEGORY
          const drawer = drawerLabelFor(targetScope)

          const existingRows = (await database.daily_data.where('category').equals('user').toArray())
            .filter(r => r.subcategory.startsWith(`${prefix}-`) && !isTombstoned(r))
          const existingInDrawer: GeneticVariantEntry[] = []
          for (const row of existingRows) {
            const parsed = parseRowEntryContent(row.content)
            if (parsed && typeof parsed.gene === 'string') {
              existingInDrawer.push(parsed as GeneticVariantEntry)
            }
          }

          const nowDate = new Date()
          const now = nowDate.toISOString()
          // Always file genetics under today's local shelf date (matching createdAt and /genetics Edit),
          // regardless of whatever date the AI passed — the shelf date is not the fact's date.
          const storageDate = format(nowDate, 'yyyy-MM-dd')
          const batchSeed = Date.now()
          const prepared = prepareGeneticVariantsWrite(
            entry as Record<string, unknown>,
            targetScope,
            existingInDrawer,
            now,
            (idx) => `var-ai-${batchSeed}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          )
          if (prepared.ok === false) {
            throw new Error(`Nothing was added to ${drawer}. ${prepared.errors.join(' ')}`)
          }

          if (prepared.toAdd.length === 0) {
            return {
              saved: false,
              date: storageDate,
              category: 'user',
              subcategory,
              drawer,
              added_count: 0,
              skipped_count: prepared.skipped.length,
              added: [],
              skipped: prepared.skipped,
              message: `All ${prepared.skipped.length} variant(s) were already in ${drawer}, so nothing new was added.`,
            }
          }

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read before trying again.')
          }

          const addedRowIds: number[] = []
          await database.transaction('rw', database.daily_data, async () => {
            for (const item of prepared.toAdd) {
              const rowTags = Array.from(new Set(['genetics', item.gene.toLowerCase(), ...(item.tags || [])]))
              const rowId = await database.daily_data.add({
                date: storageDate,
                category: 'user',
                subcategory: `${prefix}-${item.id}`,
                content: item,
                tags: rowTags,
                metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
              })
              if (typeof rowId === 'number') addedRowIds.push(rowId)
            }
          })

          // Targeted Undo: ONLY soft-deletes the exact rows added by THIS batch, never pre-existing or skipped rows.
          const undo = async () => {
            if (!hasSessionKey() || getNamespaceId() !== ns) return
            const undoNow = getCurrentTimestamp()
            await database.transaction('rw', database.daily_data, async () => {
              for (const rowId of addedRowIds) {
                const current = await database.daily_data.get(rowId)
                if (!current || current.metadata?.deleted_at) continue
                await database.daily_data.update(rowId, {
                  metadata: {
                    ...(current.metadata || {}),
                    created_at: current.metadata?.created_at || now,
                    updated_at: undoNow,
                    deleted_at: undoNow,
                    user_id: current.metadata?.user_id || 'default-user',
                    version: (current.metadata?.version || 1) + 1,
                  },
                })
              }
            })
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date: storageDate, category: 'user', subcategory } }))
            }
          }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date: storageDate, category: 'user', subcategory } }))
          }
          onWrite?.({
            date: storageDate,
            subcategory,
            action: 'added',
            summary: prepared.summary || `Added ${prepared.toAdd.length} variant(s) to ${drawer}.`,
            undo,
          })

          return {
            saved: true,
            date: storageDate,
            category: 'user',
            subcategory,
            drawer,
            added_count: prepared.toAdd.length,
            skipped_count: prepared.skipped.length,
            added: prepared.toAdd,
            skipped: prepared.skipped,
          }
        }

        // Only trackers that already keep an entries list somewhere. Stops typos and
        // stops the AI inventing a shape that no page in the app knows how to read.
        const sameTracker = (await database.daily_data.where('category').equals(category).toArray())
          .filter(r => r.subcategory === subcategory && !isTombstoned(r))
        const knownListTracker = category === 'tracker' &&
          (ENTRY_LIST_TRACKERS_WITHOUT_DATA_YET as readonly string[]).includes(subcategory)
        if (!knownListTracker && !sameTracker.some(r => entriesOfForTracker(r.content, category, subcategory) !== null)) {
          throw new Error(
            `"${category}/${subcategory}" has no days with an entries list yet, so nothing was added. ` +
            `Call chaos_list_trackers to see the exact names; only trackers with keeps_entry_list: true can be added to.`,
          )
        }

        // 📐 CHA-772: "copy the shape" used to be a request in prose. Episodes added without
        // a level showed up as "🌈 /10". Now a number field the app always fills in must be
        // a number, or an explicit null ("not recorded"); otherwise nothing is saved.
        const shapeProblems = [
          ...checkEntryShape(entry as Record<string, any>, sameTracker.flatMap(r => entriesOfForTracker(r.content, category, subcategory) || []), category === 'tracker' ? fieldsThatMayBeLeftOut(subcategory) : []),
          ...(category === 'tracker' ? checkAgainstGuide(subcategory, entry as Record<string, any>) : []),
        ]
        if (shapeProblems.length > 0) {
          throw new Error(`Nothing was added to "${subcategory}". ${shapeProblems.join(' ')}`)
        }

        const rowsThatDay = sameTracker.filter(r => r.date === date)
        const live = rowsThatDay[0] // live rows only (tombstones filtered above)
        const existingList = live ? entriesOfForTracker(live.content, category, subcategory) : []
        if (live && existingList === null) {
          throw new Error(
            `On ${date}, "${subcategory}" holds something other than an entries list, so nothing was added. ` +
            `Read that day with chaos_read_entries to see it.`,
          )
        }

        const now = getCurrentTimestamp()
        const { id: _ignoredId, source: _ignoredSource, ...fields } = entry as Record<string, any>
        const createdOk = typeof fields.createdAt === 'string' && isValid(parseISO(fields.createdAt))
        const saved = {
          ...fields,
          id: `${subcategory}-ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          date,
          createdAt: createdOk ? fields.createdAt : now,
          updatedAt: now,
          source: 'ai-mcp',
        }
        const entries = [...(existingList || []), saved]

        // 🔒 Last look before writing: same profile, still unlocked?
        if (!hasSessionKey() || getNamespaceId() !== ns) {
          throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read the day before trying again.')
        }

        if (live) {
          const baseContent =
            live.content && typeof live.content === 'object' && !Array.isArray(live.content)
              ? live.content
              : {}
          await database.daily_data.update(live.id!, {
            content: { ...baseContent, entries },
            metadata: {
              ...(live.metadata || {}),
              created_at: live.metadata?.created_at || now,
              updated_at: now,
              user_id: live.metadata?.user_id || 'default-user',
              version: (live.metadata?.version || 1) + 1,
            },
          })
        } else {
          await database.daily_data.add({
            date, category, subcategory,
            content: { entries },
            tags: [],
            metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
          })
        }

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category, subcategory } }))
        }
        onWrite?.({ date, subcategory })
        return { saved: true, date, category, subcategory, entry: saved, entries_that_day: entries.length }
      })
    }

    // ✏️ edit ONE existing entry, by the id the app gave it (Ren, 2026-12-10: "did you give yourself edit?")
    // Same fences as add, plus: trackers only, the entry must already exist, its identity
    // can't change, and the old value of everything changed is kept on the entry.
    // There is deliberately NO delete tool.
    case 'chaos_update_entry': {
      if (level !== 'readwrite') {
        throw new Error('This profile allows reading only, so nothing was changed. The user can switch it to "Read & write" in Settings → AI Access.')
      }
      if (isDemoSandbox()) throw new Error('This is the demo build; it never saves anything.')
      const { date, subcategory, id, changes } = args
      const category: string = args.category || 'tracker'
      if (!DATE_RE.test(date || '')) throw new Error('date must be YYYY-MM-DD: the day the entry is stored under.')
      if (!subcategory || typeof subcategory !== 'string') throw new Error('subcategory is required, e.g. "head-pain".')
      if (category === 'user' && isRecordKind(category, subcategory)) {
        return serialized(async () => {
          const page = storedUnder(subcategory)
          // One id can sit on two days (an old copy left behind), so the day asked for wins.
          const sameId = (await database.daily_data.where('category').equals('user').toArray())
            .filter(r => r.subcategory.startsWith(`${page}-`) && !isTombstoned(r) && Boolean(id) && parseRowEntryContent(r.content)?.id === id)
          const row = sameId.find(r => r.date === date) ?? sameId[0]
          const saved = row ? parseRowEntryContent(row.content) : null
          if (!row || row.id == null || !saved) {
            throw new Error(`Nothing in "${page}" has the id "${id}". Read it with chaos_read_entries (category "user", subcategory "${page}") and copy the id exactly.`)
          }
          if (row.date !== date) throw new Error(`That one is stored under ${row.date}, not ${date}. Nothing was changed.`)
          const now = getCurrentTimestamp()
          const edit = prepareRecordEdit(subcategory === IMAGING ? page as typeof subcategory : subcategory, saved, changes, now, format(new Date(), 'yyyy-MM-dd'))
          if (edit.ok === false) throw new Error(`Nothing was changed. ${edit.errors.join(' ')}`)
          if (edit.changed.length === 0) return { saved: false, unchanged: true, message: 'It already says that, so nothing changed.' }

          // 🔒 Last look before writing: same profile, still unlocked?
          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then try again.')
          }
          const rowId = row.id
          const before = { content: row.content, tags: row.tags }
          const version = (row.metadata?.version || 1) + 1
          await database.daily_data.update(rowId, {
            content: typeof row.content === 'string' ? JSON.stringify(edit.updated) : edit.updated,
            ...(page === LABS || !Array.isArray(edit.updated.tags) ? {} : { tags: edit.updated.tags }),
            metadata: { ...row.metadata, created_at: row.metadata?.created_at || now, updated_at: now, version },
          })
          const tellPages = () => {
            if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category: 'user', subcategory: page } }))
          }
          const undo = async () => {
            if (!hasSessionKey() || getNamespaceId() !== ns) throw new Error('Locked, or a different profile. Nothing was undone.')
            await database.transaction('rw', database.daily_data, async () => {
              const current = await database.daily_data.get(rowId)
              // Somebody touched it since. Putting the old copy back would erase that, so it stays.
              if (!current || current.metadata?.deleted_at || current.metadata?.updated_at !== now) throw new Error('It has changed since then, so it was left alone.')
              await database.daily_data.update(rowId, { ...before, metadata: { ...current.metadata, created_at: current.metadata?.created_at || now, updated_at: getCurrentTimestamp(), version: version + 1 } })
            })
            tellPages()
          }
          tellPages()
          onWrite?.({ date, subcategory: page, action: 'edited', fields: edit.changed, summary: edit.summary, undo })
          return { saved: true, date, category: 'user', subcategory: page, changed_fields: edit.changed, please_check_against_the_report: edit.pleaseCheck, entry: edit.updated }
        })
      }
      if (category !== 'tracker') throw new Error('Only trackers (category "tracker"), and lab results, medical events and imaging (category "user"), can be edited. Nothing was changed.')
      if ((NOT_EDITABLE_SUBCATEGORIES as readonly string[]).includes(subcategory)) {
        throw new Error(`"${subcategory}" belongs to the user to edit themselves; an AI can read it but not change it. Nothing was changed.`)
      }

      return serialized(async () => {
        // 💊 Medication registry edit (`tracker/medications`) — direct under Read & write,
        // old values preserved in `aiEditHistory`, visible toast summary + Undo, never deletes.
        if (category === 'tracker' && subcategory === 'medications') {
          if (!id || typeof id !== 'string') {
            throw new Error('id is required to update a medication (read medications with chaos_read_entries first).')
          }
          if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
            throw new Error('changes must be an object of fields to update.')
          }
          const guideProblems = checkAgainstGuide('medications', changes)
          if (guideProblems.length > 0) throw new Error(`Nothing was changed. ${guideProblems.join(' ')}`)

          const allMedRows = (await database.daily_data.where('category').equals('tracker').toArray())
            .filter(r => r.subcategory?.startsWith('medications-') && !isTombstoned(r))
          const targetRow = allMedRows.find(r => {
            const p = parseRowEntryContent(r.content)
            return r.subcategory === `medications-${id}` || p?.id === id
          })
          if (!targetRow || targetRow.id == null) {
            throw new Error(`No active medication found with id "${id}". Read medications with chaos_read_entries to find the exact id.`)
          }
          const existingMed = parseRowEntryContent(targetRow.content)
          if (!existingMed) {
            throw new Error(`Medication record "${id}" could not be read cleanly, so nothing was changed.`)
          }

          const medName = String(existingMed.brandName || existingMed.genericName || 'Medication')
          const proposal = describeMedicationProposal('edit', medName, existingMed, changes)
          if (proposal.changedFields.length === 0) {
            return { saved: false, unchanged: true, message: `No fields changed on ${medName}.` }
          }

          if (!hasSessionKey() || getNamespaceId() !== ns) {
            throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then try again.')
          }

          const now = getCurrentTimestamp()
          const previousContent = targetRow.content
          const rowDbId = targetRow.id
          const { updated, changedFields } = applyMedicationEdit(existingMed, changes, now)
          await database.daily_data.update(rowDbId, {
            content: typeof targetRow.content === 'string' ? JSON.stringify(updated) : updated,
            metadata: {
              ...(targetRow.metadata || {}),
              created_at: targetRow.metadata?.created_at || now,
              updated_at: now,
              user_id: targetRow.metadata?.user_id || 'default-user',
              version: (targetRow.metadata?.version || 1) + 1,
            },
          })

          const diffLine = proposal.changedFields
            .map(f => {
              const prevV = existingMed[f] ?? 'blank'
              const nextV = updated[f] ?? 'blank'
              return `${f}: ${Array.isArray(prevV) ? prevV.join(', ') : prevV} → ${Array.isArray(nextV) ? nextV.join(', ') : nextV}`
            })
            .join('; ')
          const summary = `${medName}: ${diffLine} (old values kept in history)`
          const undo = async () => {
            if (!hasSessionKey() || getNamespaceId() !== ns) return
            const undoNow = getCurrentTimestamp()
            await database.daily_data.update(rowDbId, {
              content: previousContent,
              metadata: {
                ...(targetRow.metadata || {}),
                created_at: targetRow.metadata?.created_at || now,
                updated_at: undoNow,
                user_id: targetRow.metadata?.user_id || 'default-user',
                version: (targetRow.metadata?.version || 1) + 2,
              },
            })
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new Event(MEDICATIONS_CHANGED_EVENT))
              window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date: targetRow.date, category: 'tracker', subcategory: 'medications' } }))
            }
          }

          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event(MEDICATIONS_CHANGED_EVENT))
            window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date: targetRow.date, category: 'tracker', subcategory: 'medications' } }))
          }
          onWrite?.({ date: targetRow.date, subcategory: 'medications', action: 'edited', fields: changedFields, summary, undo })
          return { saved: true, date: targetRow.date, category: 'tracker', subcategory: 'medications', changed_fields: changedFields, medication: updated }
        }

        const sameTracker = (await database.daily_data.where('category').equals(category).toArray())
          .filter(r => r.subcategory === subcategory && !isTombstoned(r))
        const live = sameTracker.find(r => r.date === date)
        const list = live ? entriesOfForTracker(live.content, category, subcategory) : null
        if (!live || list === null) {
          throw new Error(`"${subcategory}" has no entries list on ${date}, so there is nothing to edit. Read the day with chaos_read_entries to find the entry and its date.`)
        }

        const guideProblems = changes && typeof changes === 'object' ? checkAgainstGuide(subcategory, changes) : []
        if (guideProblems.length > 0) throw new Error(`Nothing was changed. ${guideProblems.join(' ')}`)

        const now = getCurrentTimestamp()
        // Throws a plain-English reason (wrong id, protected field, guessed number…), nothing saved.
        const { entries, entry, changedFields } = applyEntryEdit(
          list, id, changes, now,
          sameTracker.flatMap(r => entriesOfForTracker(r.content, category, subcategory) || []),
        )

        // 🔒 Last look before writing: same profile, still unlocked?
        if (!hasSessionKey() || getNamespaceId() !== ns) {
          throw new Error('Chaos Command locked while saving, so nothing was written. Ask the user to unlock, then read the day before trying again.')
        }

        await database.daily_data.update(live.id!, {
          content: { ...(Array.isArray(live.content) ? {} : live.content), entries },
          metadata: {
            ...(live.metadata || {}),
            created_at: live.metadata?.created_at || now,
            updated_at: now,
            user_id: live.metadata?.user_id || 'default-user',
            version: (live.metadata?.version || 1) + 1,
          },
        })

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent(MCP_DATA_CHANGED_EVENT, { detail: { date, category, subcategory } }))
        }
        onWrite?.({ date, subcategory, action: 'edited', fields: changedFields })
        return { saved: true, date, category, subcategory, changed_fields: changedFields, entry }
      })
    }

    default:
      throw new Error(`Unknown tool: ${req.tool}`)
  }
}
