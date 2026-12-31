/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Fable 5.2)
 *
 * pin-leak.golden.test.ts: the PIN a person types must never become the NAME of
 * anything the app stores (CHA-838).
 *
 * What went wrong before: every login created an empty database literally named
 * `ChaosCommand_<the PIN>`, and a dozen small settings were saved under
 * localStorage keys with the PIN in them. Anyone who could open devtools could
 * read the PIN straight off those lists. Device sync payloads carried the
 * PIN-named keys too.
 *
 * This suite does what the app does (unlock, use the helpers, save, export,
 * import) against a pretend browser, then looks at every database name and every
 * storage key and checks the PIN is in none of them. It also checks the part that
 * matters just as much: someone who ALREADY has PIN-named storage keeps all of
 * their data after the update.
 *
 * 🔒 Every PIN and every record in here is made up. The PINs contain letters that
 * can't occur in a hash, so "the PIN is not in this name" can't pass or fail by luck.
 *
 * 🧪 About the pretend browser, said plainly: this runs in node against
 * fake-indexeddb, not a real browser engine. fake-indexeddb closes a write the
 * moment the app pauses for real (off-thread) encryption, which real Chromium
 * does not do (checked 2026-12-10 against headless Chromium: 75/75 encrypted
 * writes succeeded there, most failed here). So the test swaps in a same-format
 * AES-GCM that answers immediately. Everything about NAMES, the subject of this
 * suite, is the app's real code. The encryption wrapper is a stand-in.
 *
 * It only reaches for exports that exist both before and after the fix (newer
 * ones are looked up softly), so the same file can be pointed at the old code to
 * prove these checks really fail there.
 *
 * Run: npm test   (scripts/run-goldens.mjs compiles every *.golden.test.ts here)
 */

import 'fake-indexeddb/auto' // a pretend IndexedDB for node; must load before Dexie

// --- the bits of a browser the app code looks for ---------------------------
;(globalThis as any).window = globalThis
const store = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size },
}

import * as fs from 'fs'
import * as path from 'path'
import * as nodeCrypto from 'crypto'
import Dexie from 'dexie'

// --- the immediate-answer encryption stand-in (see the header) ----------------
{
  const subtle: any = (globalThis as any).crypto.subtle
  const realImportKey = subtle.importKey.bind(subtle)
  subtle.importKey = async (format: any, data: any, alg: any, ...rest: any[]) =>
    alg === 'PBKDF2' || alg?.name === 'PBKDF2' ? { pbkdf2Material: Buffer.from(data) } : realImportKey(format, data, alg, ...rest)
  subtle.deriveKey = async (params: any, material: any) =>
    ({ aesKey: nodeCrypto.pbkdf2Sync(material.pbkdf2Material, Buffer.from(params.salt), 1000, 32, 'sha256') })
  subtle.encrypt = (params: any, key: any, data: any) => {
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', key.aesKey, Buffer.from(params.iv))
    const out = Buffer.concat([cipher.update(Buffer.from(data)), cipher.final(), cipher.getAuthTag()])
    return Promise.resolve(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength))
  }
  subtle.decrypt = (params: any, key: any, data: any) => {
    const buf = Buffer.from(data)
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', key.aesKey, Buffer.from(params.iv))
    decipher.setAuthTag(buf.subarray(buf.length - 16))
    const out = Buffer.concat([decipher.update(buf.subarray(0, buf.length - 16)), decipher.final()])
    return Promise.resolve(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength))
  }
}

import { deriveSession, namespaceForPin, getNamespaceId, clearSessionKey, clearNamespacePointer } from '../database/session-crypto'
import * as dexieDb from '../database/dexie-db'
import { ChaosCommandCenterDB, getDB, closeDB, initializeDatabase, deleteProfile } from '../database/dexie-db'
import { migratePlaintextProfileIfNeeded } from '../database/migrate-to-encrypted'
import { exportAllData, importData } from '../database/migration-helper'
import { migrateProfileKeys, setPref, getPref } from '../prefs'
import { getCelebrationDisabled, setCelebrationForTracker } from '../celebration-prefs'
import { hideCustomTracker, getHiddenCustomTrackers } from '../custom-trackers-hidden'
import { createRoutine, listRoutines } from '../routines/routines-config'
import { markNothingToLog, getClearedTrackers } from '../routines/routine-cleared'
import { markSkipped, getSkippedTrackers } from '../routines/routine-skipped'
import { startRun, getRunStart } from '../routines/routine-session'
import { recordSurvival, loadSurvivalState } from '../survival-check'

// Added by the fix; looked up softly so this file still loads against the old code.
let profileKey: any = {}
try { profileKey = require('../profile-key') } catch { /* old code: module not there yet */ }

/** What a hashed profile id looks like. The test's own ruler, not the app's. */
const looksHashed = (s: string) => /^[0-9a-f]{32}$/.test(s)
/** Where parked legacy rows live (must match parkedLegacyNamespace in dexie-db.ts). */
const parkedNamespace = (ns: string): string =>
  (dexieDb as any).parkedLegacyNamespace ? (dexieDb as any).parkedLegacyNamespace(ns) : `legacy_${ns}`

/**
 * Every per-profile localStorage key the app has ever written with a profile id in
 * its name, as `[prefix, separator]`. This is the TEST's own list of what exists on
 * real devices today, written out by hand so it can't quietly agree with a mistake
 * in the app's list (lib/profile-key.ts).
 */
const KEY_FAMILIES_IN_THE_WILD: Array<[string, '-' | '_']> = [
  ['chaos-onboarding-complete', '-'], ['chaos-personalization-prompted', '-'],
  ['chaos-celebration-defaults-applied', '-'], ['chaos-celebration-disabled', '-'],
  ['chaos-custom-trackers-hidden', '-'],
  ['daily-tasks', '-'], ['gear-check', '-'], ['gear-items', '-'], ['schedule', '-'],
  ['selfcare-items', '-'], ['selfcare-state', '-'],
  ['chaos-routines', '-'], ['chaos-routine-run', '-'], ['chaos-routine-cleared', '-'], ['chaos-routine-skipped', '-'],
  ['survivalCount', '_'], ['lastCheckedDate', '_'], ['survivalChecked', '_'], ['chaos-survival-migrated', '_'],
]

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

// Quiet the app's own chatter so the PASS/FAIL lines are readable. We keep a copy
// of everything it tried to print, because "the PIN is not in the logs" is a check.
const logged: string[] = []
const realLog = console.log
for (const level of ['log', 'warn', 'error', 'info'] as const) {
  const original = console[level].bind(console)
  ;(console as any)[level] = (...args: unknown[]) => {
    const line = args.map(a => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
    if (/^\s+(PASS|FAIL)\s/.test(line) || line.startsWith('\n') || line.startsWith('===')) original(...args)
    else logged.push(line)
  }
}

const SCHEMA = {
  daily_data: '++id, date, [date+category], [date+category+subcategory], category, subcategory, *tags, metadata.created_at',
  user_tags: '++id, tag_name, *category_restrictions, is_hidden, created_at',
  image_blobs: '++id, blob_key, mime_type, size, created_at, *linked_records',
  pattern_snapshots: '++id, run_at, window_days, is_auto',
}
const NOW = '2026-01-02T03:04:05.000Z'
const row = (date: string, sub: string, content: unknown) => ({
  date, category: 'tracker', subcategory: sub, content, tags: [],
  metadata: { created_at: NOW, updated_at: NOW, user_id: 'default-user', version: 1 },
})

async function dbNames(): Promise<string[]> {
  return (await indexedDB.databases()).map(d => d.name || '')
}
const keyNames = () => Array.from(store.keys())
/** Names that contain the PIN. We report HOW MANY, never the names (they'd print the PIN). */
const holding = (names: string[], pin: string) => names.filter(n => n.includes(pin)).length

/** Make an old-style database named after the raw PIN, the way pre-fix builds did. */
async function makeLegacyDb(pin: string, rows: any[], tags: any[] = []) {
  const legacy = new Dexie(`ChaosCommand_${pin}`)
  legacy.version(2).stores(SCHEMA)
  await legacy.open()
  if (rows.length) await legacy.table('daily_data').bulkAdd(rows)
  if (tags.length) await legacy.table('user_tags').bulkAdd(tags)
  legacy.close()
}

/** What login does, in the same order (lib/contexts/user-context.tsx). */
async function unlock(pin: string) {
  const ns = await deriveSession(pin)
  migrateProfileKeys(pin, ns)
  let migration: any = null
  let migrationError: unknown = null
  try { migration = await migratePlaintextProfileIfNeeded(pin) } catch (e) { migrationError = e }
  await initializeDatabase()
  return { ns, migration, migrationError }
}
function lock() {
  closeDB()
  clearSessionKey()
  clearNamespacePointer()
}

async function main() {
  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n1. A brand-new profile: nothing is named after the PIN')
  {
    const PIN = 'zq7391new'
    const { ns } = await unlock(PIN)

    // The exact call the old login hook made: "initialise the database for <raw PIN>".
    await initializeDatabase(PIN)
    check('asking the database layer to open "<raw PIN>" creates no PIN-named database',
      holding(await dbNames(), PIN) === 0, `${holding(await dbNames(), PIN)} database name(s) contain the PIN`)

    let refused = false
    try { new ChaosCommandCenterDB(PIN) } catch { refused = true }
    check('the database class refuses a raw PIN as its name', refused)
    refused = false
    try { getDB(PIN) } catch { refused = true }
    check('getDB refuses a raw PIN as its name', refused)
    check('...and still opens a hashed id', (() => { try { getDB(ns); return true } catch { return false } })())

    // Use every helper the way the screens do: they all pass the raw PIN along.
    await getDB().daily_data.add(row('2026-01-02', 'pain', { level: 3 }) as any)
    setPref('chaos-theme', 'teal')
    getCelebrationDisabled(PIN)
    setCelebrationForTracker('sleep', PIN, false)
    hideCustomTracker('custom_1', PIN)
    const routine = createRoutine(PIN, { name: 'Morning' })
    markNothingToLog(PIN, routine!.id, '2026-01-02', 'seizure')
    markSkipped(PIN, routine!.id, '2026-01-02', 'pain')
    startRun(PIN, routine!.id)
    await recordSurvival(PIN)

    check('settings were really saved (this test is not passing on an empty store)', keyNames().length >= 8, `${keyNames().length} keys`)
    check('no localStorage key name contains the PIN',
      holding(keyNames(), PIN) === 0, `${holding(keyNames(), PIN)} key name(s) contain the PIN`)
    check('no localStorage VALUE contains the PIN',
      Array.from(store.values()).filter(v => v.includes(PIN)).length === 0)
    check('no database name contains the PIN', holding(await dbNames(), PIN) === 0)
    check('every profile database is named with a hashed id',
      (await dbNames()).filter(n => n.startsWith('ChaosCommand_')).every(n => looksHashed(n.slice('ChaosCommand_'.length))))

    // ...and the helpers still find what they saved.
    check('routine reads back', listRoutines(PIN).length === 1)
    check('hidden custom tracker reads back', getHiddenCustomTrackers(PIN).has('custom_1'))
    check('celebration opt-out reads back', getCelebrationDisabled(PIN).has('sleep'))
    check('"nothing to log" mark reads back', getClearedTrackers(PIN, routine!.id, '2026-01-02').has('seizure'))
    check('skip mark reads back', getSkippedTrackers(PIN, routine!.id, '2026-01-02').has('pain'))
    check('routine run stamp reads back', getRunStart(PIN, routine!.id) !== null)
    check('survival check reads back', (await loadSurvivalState(PIN)).checkedToday === true)

    // A backup / sync payload is a file that leaves the device.
    const exported = await exportAllData(PIN)
    check('the export (backup + sync payload) does not contain the PIN', !exported.includes(PIN))
    const exportedKeys = Object.keys(JSON.parse(exported).local_storage)
    check('the export still carries the small settings', exportedKeys.length >= 4, `${exportedKeys.length} keys`)

    check('nothing the app logged contains the PIN', logged.filter(l => l.includes(PIN)).length === 0)
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n2. An existing user: PIN-named localStorage keys are carried over, not lost')
  {
    store.clear()
    const PIN = 'zq5520old'
    const NEIGHBOUR = `${PIN}9` // a different profile whose PIN merely starts the same
    const ns = await namespaceForPin(PIN)
    const oldRoutine = { id: 'r_old', name: 'Evening', emoji: '🌙', trackers: [], timeWindow: 'custom', createdAt: NOW }

    // One old-style key per family, each with its own value so we can tell them apart.
    const seeded: Array<[string, string]> = []
    for (const [prefix, sep] of KEY_FAMILIES_IN_THE_WILD) {
      seeded.push([`${prefix}${sep}${PIN}`, `value-of-${prefix}`])
      store.set(`${prefix}${sep}${NEIGHBOUR}`, 'neighbour')
    }
    for (const [k, v] of seeded) store.set(k, v)
    store.set(`chaos-routines-${PIN}`, JSON.stringify([oldRoutine]))
    store.set(`chaos-custom-trackers-hidden-${PIN}`, JSON.stringify(['custom_9']))
    store.set(`daily-tasks-${PIN}-2026-01-02`, JSON.stringify([{ id: 't1', text: 'meds' }]))
    store.set(`chaos-routine-skipped-${PIN}-r_old-2026-01-02`, JSON.stringify(['pain']))
    store.set(`survivalCount_${PIN}`, '41')
    store.set(`chaos-pref:${PIN}:chaos-theme`, 'purple')
    store.set('chaos-user-pin', PIN)            // pre-encryption "who is logged in"
    store.set('currentUserPin', PIN)
    store.set('chaos-test-pins', JSON.stringify([PIN]))
    const neighbourBefore = keyNames().filter(k => k.includes(NEIGHBOUR)).length

    await unlock(PIN)

    check('after login, no key name contains the PIN',
      keyNames().filter(k => k.includes(PIN) && !k.includes(NEIGHBOUR)).length === 0)
    check('after login, no value is a raw PIN',
      Array.from(store.entries()).filter(([k, v]) => v.includes(PIN) && !k.includes(NEIGHBOUR)).length === 0)
    check("another profile's keys are untouched",
      keyNames().filter(k => k.includes(NEIGHBOUR)).length === neighbourBefore &&
      Array.from(store.entries()).filter(([k]) => k.includes(NEIGHBOUR)).every(([, v]) => v === 'neighbour'))

    let carried = 0
    for (const [prefix, sep] of KEY_FAMILIES_IN_THE_WILD) {
      if (store.get(`${prefix}${sep}${ns}`) !== undefined) carried++
    }
    check('every key family arrived under the hashed name', carried === KEY_FAMILIES_IN_THE_WILD.length, `${carried}/${KEY_FAMILIES_IN_THE_WILD.length}`)
    const appList: string[] = (profileKey.PROFILE_KEY_FAMILIES || []).map((f: any) => `${f.prefix}${f.sep}`)
    check("the app's own family list covers every family this test knows about",
      KEY_FAMILIES_IN_THE_WILD.every(([prefix, sep]) => appList.includes(`${prefix}${sep}`)))
    check('the routine survives', listRoutines(PIN).some(r => r.id === 'r_old' && r.name === 'Evening'))
    check('the hidden tracker survives', getHiddenCustomTrackers(PIN).has('custom_9'))
    check('the dated task list survives', store.get(`daily-tasks-${ns}-2026-01-02`) === JSON.stringify([{ id: 't1', text: 'meds' }]))
    check('the routine skip mark survives', getSkippedTrackers(PIN, 'r_old', '2026-01-02').has('pain'))
    check('the survival streak number survives', store.get(`survivalCount_${ns}`) === '41')
    check('the theme survives', getPref('chaos-theme') === 'purple')

    // A value that already exists under the hashed name is never written over.
    store.set(`schedule-${ns}`, 'newer')
    store.set(`schedule-${PIN}`, 'older')
    migrateProfileKeys(PIN, ns)
    check('an existing hashed value is kept, not overwritten', store.get(`schedule-${ns}`) === 'newer')
    const keysBefore = JSON.stringify(Array.from(store.entries()).sort())
    migrateProfileKeys(PIN, ns)
    check('running the rename again changes nothing (safe every login)', JSON.stringify(Array.from(store.entries()).sort()) === keysBefore)
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n3. An existing user: the empty PIN-named database from the old bug is removed, data untouched')
  {
    store.clear()
    const PIN = 'zq8102stub'
    // First visit: the profile gets real data in its hashed database.
    await unlock(PIN)
    await getDB().daily_data.bulkAdd([row('2026-01-02', 'pain', { level: 7 }), row('2026-01-03', 'sleep', { hours: 6 })] as any)
    lock()
    // What the old build left behind on every login: an EMPTY database named after the PIN.
    await makeLegacyDb(PIN, [])
    check('(setup) the PIN-named database exists', holding(await dbNames(), PIN) === 1)

    const { migration, migrationError } = await unlock(PIN)
    check('login did not error', migrationError === null)
    check('the empty PIN-named database is gone', holding(await dbNames(), PIN) === 0, migration?.reason)
    const rows = await getDB().daily_data.toArray()
    check('the real data is all still there', rows.length === 2, `${rows.length} rows`)
    check('...and still readable', rows.some(r => r.subcategory === 'pain' && (r.content as any).level === 7))
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n4. An existing user: data still in a PIN-named database is moved across, then opens')
  {
    store.clear()
    const PIN = 'zq3344data'
    const ns = await namespaceForPin(PIN)
    const builtin = (name: string) => ({ tag_name: name, color: '#EF4444', category_restrictions: [], is_hidden: false, is_system: true, created_at: NOW, updated_at: NOW })
    await makeLegacyDb(PIN,
      [row('2025-12-30', 'pain', { level: 5, note: 'legacy entry' }), row('2025-12-31', 'mood', { mood: 'ok' }), row('2026-01-01', 'sleep', { hours: 8 })],
      [builtin('NOPE'), builtin('I KNOW'), builtin('my-own-tag')])

    // The awkward real-world case: the hashed database already exists and already
    // has the two built-in tags (from an earlier login), but no entries yet. The
    // old migration tripped over those two tags and moved nothing.
    await deriveSession(PIN)
    await initializeDatabase()
    lock()

    const { migration, migrationError } = await unlock(PIN)
    check('login did not error', migrationError === null, String(migrationError))
    check('the data was moved', migration?.migrated === true, migration?.reason)
    const rows = await getDB().daily_data.toArray()
    check('all 3 entries open after the update', rows.length === 3, `${rows.length} rows`)
    check('...with their content intact', rows.some(r => (r.content as any)?.note === 'legacy entry'))
    const tagNames = (await getDB().user_tags.toArray()).map(t => t.tag_name).sort()
    check("the user's own tag came across and built-in tags weren't doubled",
      JSON.stringify(tagNames) === JSON.stringify(['I KNOW', 'NOPE', 'my-own-tag']), tagNames.join(','))
    check('the PIN-named database is gone', holding(await dbNames(), PIN) === 0)

    // At rest it is now encrypted (peek without the app's decrypting layer).
    closeDB()
    const peek = new Dexie(`ChaosCommand_${ns}`)
    await peek.open()
    const atRest = await peek.table('daily_data').toArray()
    peek.close()
    check('moved entries are encrypted at rest', atRest.length === 3 && atRest.every(r => typeof r.content === 'string' && r.content.startsWith('enc:v1:')))
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n5. Both databases hold data: nothing is merged, overwritten or deleted')
  {
    store.clear()
    const PIN = 'zq6677both'
    const ns = await namespaceForPin(PIN)
    await unlock(PIN)
    await getDB().daily_data.bulkAdd([row('2026-01-02', 'pain', { level: 2, where: 'current' })] as any)
    lock()
    await makeLegacyDb(PIN, [row('2026-01-02', 'pain', { level: 9, where: 'legacy' }), row('2025-11-11', 'mood', { where: 'legacy' })])

    const { migration, migrationError } = await unlock(PIN)
    check('login did not error', migrationError === null, String(migrationError))
    check('the legacy rows were parked, not merged', migration?.parked === true && migration?.migrated === false, migration?.reason)
    const current = await getDB().daily_data.toArray()
    check('what the user sees is unchanged (1 entry, the current one)',
      current.length === 1 && (current[0].content as any).where === 'current')
    check('the PIN-named database is gone', holding(await dbNames(), PIN) === 0)

    const parkedName = `ChaosCommand_${parkedNamespace(ns)}`
    check('a parked database exists, named with the hashed id', (await dbNames()).includes(parkedName))
    const parked = new ChaosCommandCenterDB(parkedNamespace(ns))
    await parked.open()
    const parkedRows = await parked.daily_data.toArray()
    parked.close()
    check('both legacy entries are in it, readable with this PIN',
      parkedRows.length === 2 && parkedRows.every(r => (r.content as any).where === 'legacy'), `${parkedRows.length} rows`)
    const peek = new Dexie(parkedName)
    await peek.open()
    const atRest = await peek.table('daily_data').toArray()
    peek.close()
    check('parked entries are encrypted at rest', atRest.every(r => typeof r.content === 'string' && r.content.startsWith('enc:v1:')))

    // If a PIN-named database somehow shows up AGAIN, the park is not overwritten
    // and the new arrival is left exactly where it is.
    lock()
    await makeLegacyDb(PIN, [row('2025-10-10', 'sleep', { where: 'second legacy' })])
    const again = await unlock(PIN)
    check('a second legacy database is left intact rather than overwriting the park',
      again.migration?.reason === 'legacy-db-kept-park-occupied' && holding(await dbNames(), PIN) === 1)
    const stillParked = new ChaosCommandCenterDB(parkedNamespace(ns))
    await stillParked.open()
    check('the park still holds its original 2 entries', (await stillParked.daily_data.count()) === 2)
    stillParked.close()

    // "Delete my data" must take the parked copy too.
    await deleteProfile(getNamespaceId()!)
    check('deleting the profile also deletes its parked database', !(await dbNames()).includes(parkedName))
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n6. Restoring an OLD backup (PIN-named keys inside) works and writes no PIN-named key')
  {
    store.clear()
    const PIN = 'zq9900bkup'
    const { ns } = await unlock(PIN)
    const oldBackup = JSON.stringify({
      version: '1.1',
      exported_at: NOW,
      daily_data: [row('2025-09-09', 'pain', { level: 4, from: 'backup' })],
      user_tags: [],
      image_blobs: [],
      local_storage: {
        [`chaos-routines-${PIN}`]: JSON.stringify([{ id: 'r_b', name: 'From backup', emoji: '📋', trackers: [], timeWindow: 'custom', createdAt: NOW }]),
        [`survivalCount_${PIN}`]: '12',
        [`lastCheckedDate_${PIN}`]: '2025-09-09',
        [`survivalChecked_${PIN}`]: 'true',
        [`daily-tasks-${PIN}-2025-09-09`]: JSON.stringify([{ id: 't9', text: 'call clinic' }]),
        [`schedule-${PIN}`]: '[]',
        'some-key-we-do-not-know': 'ignored',
      },
    })
    await importData(oldBackup)
    check('the backup entry was restored', (await getDB().daily_data.toArray()).some(r => (r.content as any)?.from === 'backup'))
    check('the backup routine was restored', listRoutines(PIN).some(r => r.id === 'r_b'))
    check('the backup streak was restored', store.get(`survivalCount_${ns}`) === '12' && store.get(`survivalChecked_${ns}`) === 'true')
    check('the backup task list was restored', store.get(`daily-tasks-${ns}-2025-09-09`) !== undefined)
    check('no key name contains the PIN after the restore', holding(keyNames(), PIN) === 0, `${holding(keyNames(), PIN)} key(s)`)
    check('an unknown key in the file is not written', !store.has('some-key-we-do-not-know'))

    // A PIN is free text and may contain a dash; the day is read from the END of the key.
    check('a dated key from a dashed PIN keeps only the day',
      profileKey.rekeyImportedKey?.('gear-check-12-34-2026-01-02', ns) === `gear-check-${ns}-2026-01-02`)
    check('renaming is anchored on the whole id ("12" never matches "123")',
      profileKey.renameProfileKey?.('schedule-123', '12', ns) === null && profileKey.renameProfileKey?.('schedule-12', '12', ns) === `schedule-${ns}`)
    lock()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n7. The remembered profile pointer is only trusted if it looks like a hash')
  {
    store.clear()
    store.set('cc.ns', '1234')
    check('a non-hash pointer is treated as "nobody logged in"', getNamespaceId() === null)
    store.set('cc.ns', 'a'.repeat(32))
    check('a hash-shaped pointer is accepted', getNamespaceId() === 'a'.repeat(32))
    store.clear()
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n8. Source check: no code builds a name or a log line out of a PIN variable')
  {
    // Lines that are ALLOWED to put a PIN variable in a template, and why.
    const allowed: Array<[file: string, lineContains: string, why: string]> = [
      ['lib/database/migrate-to-encrypted.ts', 'const oldName = `ChaosCommand_${rawPin}`', 'finds the old database in order to retire it'],
      ['lib/prefs.ts', 'const colonOld = `${NS}:${rawPin}:`', 'finds old pref keys in order to rename them'],
      ['lib/prefs.ts', 'return `${NS}:${pin}:${key}`', 'variable is the hashed id (older naming)'],
      ['lib/database/session-crypto.ts', '`cc-ns-v1:${pin}`', 'input to the hash itself'],
      ['lib/database/secure-pin-database-architecture.ts', '${pin}', 'input to a hash / key derivation (unused module)'],
      ['lib/database/secure-pin-database-architecture.ts', 'hashPin(pin)', 'the PIN is hashed before it is used (unused module)'],
      ['components/test-pin-manager.tsx', 'Delete test PIN "${pin}"', 'on-screen text in the developer tool'],
      ['components/test-pin-manager.tsx', 'Test PIN created: ${newPin}', 'on-screen text in the developer tool'],
      ['components/test-pin-manager.tsx', 'Custom test PIN created: ${customPin}', 'on-screen text in the developer tool'],
      ['components/test-pin-manager.tsx', 'Switched to PIN: ${pin}', 'on-screen text in the developer tool'],
      ['app/layout.tsx', "'chaos-pref:' + pin + ':'", 'variable is the hashed id read from cc.ns'],
    ]
    const pinInTemplate = /\$\{[^}]*\b(pin|[A-Za-z]\w*Pin)\b[^}]*\}/
    const pinConcat = /(['"`]\s*\+\s*(pin|[A-Za-z]\w*Pin)\b)|(\b(pin|[A-Za-z]\w*Pin)\s*\+\s*['"`])/
    const root = process.cwd()
    const offenders: string[] = []
    let filesScanned = 0
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full); continue }
        if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.ts$/.test(entry.name) || /^_.*_test\.ts$/.test(entry.name)) continue
        filesScanned++
        const rel = path.relative(root, full).replace(/\\/g, '/')
        fs.readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, i) => {
          const trimmed = line.trim()
          if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return
          if (!pinInTemplate.test(line) && !pinConcat.test(line)) return
          if (allowed.some(([f, frag]) => f === rel && line.includes(frag))) return
          offenders.push(`${rel}:${i + 1}`)
        })
      }
    }
    for (const dir of ['app', 'components', 'lib', 'modules', 'hooks', 'shared']) {
      if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir))
    }
    check('the scan actually read the source tree', filesScanned > 200, `${filesScanned} files`)
    check('no un-allowlisted line interpolates a PIN variable into a string', offenders.length === 0, offenders.join(', '))

    const hook = fs.readFileSync(path.join(root, 'lib/database/hooks/use-database.ts'), 'utf8')
    check('the login hook no longer hands the raw PIN to initializeDatabase', !/initializeDatabase\(\s*userPin\s*\)/.test(hook))
    const wrapper = fs.readFileSync(path.join(root, 'components/app-wrapper.tsx'), 'utf8')
    check('the welcome card no longer receives the PIN at all', !/<NewUserWelcome[^>]*\bpin=/.test(wrapper))
  }

  // ───────────────────────────────────────────────────────────────────────────
  console.log('\n9. Across every scenario above')
  {
    const pins = ['zq7391new', 'zq5520old', 'zq8102stub', 'zq3344data', 'zq6677both', 'zq9900bkup']
    check('nothing the app logged contains any of the PINs', logged.filter(l => pins.some(p => l.includes(p))).length === 0)
    check('the app did log things (so that check had something to look at)', logged.length > 10, `${logged.length} lines`)
  }

  realLog(`\n${failed === 0 ? '✅ pin-leak goldens passed' : `❌ pin-leak goldens: ${failed} FAILED`}`)
  process.exit(failed === 0 ? 0 : 1)
}

main().catch(e => { realLog('pin-leak goldens crashed:', e); process.exit(1) })
