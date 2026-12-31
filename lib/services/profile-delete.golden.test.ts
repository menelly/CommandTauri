/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6) · the bug was Nova's find
 *
 * profile-delete.golden.test.ts: when the app says "Done, permanently deleted", it's true.
 *
 * What went wrong before: if another window held the profile's database open, the browser
 * refused to remove it, and the app said "Done" with every entry still sitting there. The
 * daily tasks, routines, schedule and survival count were never deleted at all.
 *
 * 🔒 Everything in here is made up. 🧪 It runs against fake-indexeddb, a pretend browser.
 * Run: npm test
 */

import 'fake-indexeddb/auto' // must load before Dexie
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

import Dexie from 'dexie'
import { deleteProfile } from '../database/dexie-db'

let pass = 0, fail = 0
function check(name: string, ok: boolean) {
  if (ok) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}`) }
}

const MINE = 'a'.repeat(32), THEIRS = 'b'.repeat(32)
const SCHEMA = {
  daily_data: '++id, date, [date+category], [date+category+subcategory], category, subcategory, *tags, metadata.created_at',
  user_tags: '++id, tag_name, *category_restrictions, is_hidden, created_at',
  image_blobs: '++id, blob_key, mime_type, size, created_at, *linked_records',
  pattern_snapshots: '++id, run_at, window_days, is_auto',
}

/** Make a profile with one row in every table, the way the disk would hold it. */
async function makeProfile(ns: string) {
  const db = new Dexie(`ChaosCommand_${ns}`)
  db.version(2).stores(SCHEMA)
  await db.open()
  await db.table('daily_data').add({ date: '2025-01-01', category: 'tracker', subcategory: 'pain', content: 'enc:v1:made-up', tags: [], metadata: {} })
  await db.table('user_tags').add({ tag_name: 'made-up' })
  await db.table('image_blobs').add({ blob_key: 'k' })
  await db.table('pattern_snapshots').add({ run_at: '2025-01-01', snapshot_json: 'enc:v1:made-up' })
  db.close()
}
const LISTS = (ns: string) => [`daily-tasks-${ns}-2025-01-01`, `chaos-routines-${ns}`, `schedule-${ns}`, `survivalCount_${ns}`, `chaos-pref:${ns}:chaos-theme`, `chaos-med-reminder-keys:${ns}`, `cc.salt.${ns}`]
async function fresh() {
  for (const d of await indexedDB.databases()) await Dexie.delete(d.name!)
  store.clear()
  for (const ns of [MINE, `legacy_${MINE}`, THEIRS]) await makeProfile(ns)
  for (const ns of [MINE, THEIRS]) for (const k of LISTS(ns)) store.set(k, 'made-up')
  store.set('cc.ns', MINE)
  store.set('chaos-date-format', 'device-wide')
}
/** Another window holding the database open and NOT letting go when asked. */
const holdOpen = (ns: string) => new Promise<IDBDatabase>((resolve, reject) => {
  const req = indexedDB.open(`ChaosCommand_${ns}`)
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
const rowsIn = async (held: IDBDatabase) => {
  let n = 0
  for (const t of Array.from(held.objectStoreNames)) n += await new Promise<number>((resolve, reject) => {
    const r = held.transaction(t).objectStore(t).count()
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
  })
  return n
}
const names = async () => (await indexedDB.databases()).map(d => d.name!)

async function main() {
  console.log('\n1. An ordinary delete')
  await fresh()
  const plain = await deleteProfile(MINE, 50)
  const left = await names()
  check('the database and its parked copy are gone', !left.some(n => n.includes(MINE)))
  check('nobody else had it open, and it says so', plain.openElsewhere === false)
  check('the small lists went too', LISTS(MINE).every(k => !store.has(k)))
  check("the other person's database is still there", left.includes(`ChaosCommand_${THEIRS}`))
  check("the other person's small lists are still there", LISTS(THEIRS).every(k => store.has(k)))
  check('device-wide settings are still there', store.get('chaos-date-format') === 'device-wide')
  const theirs = await holdOpen(THEIRS)
  check("every one of the other person's rows is still there", (await rowsIn(theirs)) === 4)
  theirs.close()

  console.log('\n2. Another window is holding it open')
  await fresh()
  const held = await holdOpen(MINE)
  const blocked = await deleteProfile(MINE, 50)
  check('it says another window has it open', blocked.openElsewhere === true)
  check('and every row is really gone anyway', (await rowsIn(held)) === 0)
  held.close()

  await new Promise(r => setTimeout(r, 50))
  check('and once that window closes, the database itself goes', !(await names()).includes(`ChaosCommand_${MINE}`))

  console.log('\n3. The erasing itself fails')
  await fresh()
  const realClear = IDBObjectStore.prototype.clear
  IDBObjectStore.prototype.clear = function (this: IDBObjectStore) {
    if (this.name === 'pattern_snapshots') throw new Error('pretend disk trouble')
    return realClear.call(this)
  }
  let said = ''
  try { await deleteProfile(MINE, 50) } catch (e) { said = (e as Error).message }
  IDBObjectStore.prototype.clear = realClear
  check('it does NOT claim success', said !== '')
  const still = await holdOpen(MINE)
  check('nothing was half-erased: all four rows are still there', (await rowsIn(still)) === 4)
  still.close()
  check('the small lists are still there too', LISTS(MINE).every(k => store.has(k)))

  console.log('\n4. Somebody else unlocked while "are you sure?" was on the screen')
  await fresh()
  store.set('cc.ns', THEIRS)
  let refused = ''
  try { await deleteProfile(MINE, 50) } catch (e) { refused = (e as Error).message }
  check('it refuses', /nothing was deleted/.test(refused))
  for (const who of [MINE, THEIRS]) {
    const db = await holdOpen(who)
    check(`${who === MINE ? 'the first' : 'the second'} person still has every row`, (await rowsIn(db)) === 4)
    db.close()
  }
  check('nobody was logged out by it', store.get('cc.ns') === THEIRS)

  console.log(`\n${pass} passed, ${fail} failed\n`)
  process.exit(fail ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(1) })
