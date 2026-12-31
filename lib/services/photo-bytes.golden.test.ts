/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * photo-bytes.golden.test.ts: a picture that goes into a backup comes back out.
 *
 * Before 1.1.1 every backup and every sync carried the NAME of each photo and an
 * empty box ({}) where the photo should be. These checks do the real round trip
 * (save, export to text, wipe, import) and compare the bytes.
 *
 * 🔒 Every "picture" here is made-up bytes. 🧪 It runs in node on a pretend
 * IndexedDB with stand-in encryption, not in a phone's browser.
 *
 * Run: npm test
 */

import 'fake-indexeddb/auto'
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

import * as nodeCrypto from 'crypto'

// --- the immediate-answer encryption stand-in (why: see pin-leak.golden.test.ts) ----------------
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

import { deriveSession, namespaceForPin } from '../database/session-crypto'
import { closeDB, db, getDB, initializeDatabase } from '../database/dexie-db'
import { exportAllData, leftOutNote, importData } from '../database/migration-helper'
import { packPatternHistory } from '../database/pattern-history-backup'
import { evidenceFromRows, fitPhoto } from './report-evidence'

// Looked up softly, so this same file can run against the old code and fail there.
let pb: any = {}
try { pb = require('../database/photo-bytes') } catch { /* old code */ }

let failed = 0
const say = console.log.bind(console)
for (const l of ['log', 'warn', 'error', 'info'] as const) console[l] = () => {}
function check(name: string, ok: boolean, detail = '') {
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`)
  if (!ok) failed++
}

/** Made-up picture bytes: every value 0 to 255 appears, which is what trips up bad text conversions. */
const picture = (size: number, seed: number) => Uint8Array.from({ length: size }, (_, i) => (i * 7 + seed) % 256)
const row = (key: string, bytes: Uint8Array, type = 'image/jpeg') => ({
  blob_key: key, blob_data: new Blob([bytes as any], { type }), filename: `${key}.jpg`,
  mime_type: type, size: bytes.length, created_at: '2026-05-06T12:00:00.000Z', linked_records: ['entry-1'],
})
const rowsFor = (key: string) => db.image_blobs.where('blob_key').equals(key).toArray()
async function sameBytes(key: string, want: Uint8Array): Promise<boolean> {
  const rows: any[] = await rowsFor(key)
  if (rows.length !== 1 || typeof rows[0].blob_data?.arrayBuffer !== 'function') return false
  return Buffer.from(await rows[0].blob_data.arrayBuffer()).equals(Buffer.from(want))
}

async function main() {
  const PIN = 'zq1229photo'
  await deriveSession(PIN)
  await initializeDatabase(await namespaceForPin(PIN))

  const small = picture(300, 1)
  const big = picture(3_000_000, 5) // about the size of a phone photo, and bigger than one packing slice

  say('\n1. A backup carries the picture')
  await db.image_blobs.clear()
  await db.image_blobs.add(row('small', small) as any)
  await db.image_blobs.add(row('big', big, 'image/png') as any)
  const backup = await exportAllData()
  await db.image_blobs.clear()
  await importData(backup)
  check('a small picture comes back byte for byte', await sameBytes('small', small))
  check('a phone-sized picture comes back byte for byte', await sameBytes('big', big))
  const b: any = (await rowsFor('big'))[0]
  check('it remembers what kind of picture it is', b?.mime_type === 'image/png' && b?.blob_data?.type === 'image/png')
  check('it remembers its file name and entry', b?.filename === 'big.jpg' && b?.linked_records?.[0] === 'entry-1')

  say('\n2. Restoring twice, or on top of what is there')
  await importData(backup)
  check('restoring again makes no second copy', (await db.image_blobs.count()) === 2, `${await db.image_blobs.count()}`)
  await db.image_blobs.clear()
  await db.image_blobs.add(row('small', big) as any)
  await importData(backup)
  check('a real picture already here is never overwritten', await sameBytes('small', big))

  say('\n3. Empty boxes from older versions')
  const oldStyle = JSON.stringify({ version: '1.1', daily_data: [], user_tags: [], image_blobs: [{ id: 1, blob_key: 'husk', blob_data: {}, mime_type: 'image/jpeg', size: 300, created_at: 'x' }] })
  await db.image_blobs.clear()
  await importData(oldStyle)
  check('an old backup does not save an empty box', (await db.image_blobs.count()) === 0)
  await db.image_blobs.clear()
  await db.image_blobs.add({ blob_key: 'small', blob_data: {}, mime_type: 'image/jpeg', size: 300, created_at: 'x' } as any)
  await importData(backup)
  check('an empty box already here turns into the picture', await sameBytes('small', small))
  await db.image_blobs.clear()
  await db.image_blobs.add({ blob_key: 'husk', blob_data: {}, mime_type: 'image/jpeg', size: 300, created_at: 'x' } as any)
  check('an empty box is not put into a new backup', JSON.parse(await exportAllData()).image_blobs.length === 0)

  say('\n4. Damaged pictures')
  if (pb.packPhoto) {
    const packed = await pb.packPhoto(row('cut', small))
    await db.image_blobs.clear()
    const r = await pb.importPackedPhotos([
      { ...packed, data_base64: packed.data_base64.slice(0, 40) }, { ...packed, data_base64: '***' },
      { ...packed, data_base64: '' }, { ...packed, blob_key: '' }, null, 'nope',
    ])
    check('half, garbled, empty, nameless and nonsense are all skipped', r.skipped === 6 && r.added === 0, JSON.stringify(r))
    check('...and none of them got saved', (await db.image_blobs.count()) === 0)
    let threw = false
    try { await pb.packPhoto({ blob_key: 'x', blob_data: {} }) } catch { threw = true }
    check('packing an empty box refuses out loud', threw)
    check('isRealPhoto says no to {}, nothing, and zero bytes',
      !pb.isRealPhoto({ blob_data: {} }) && !pb.isRealPhoto({}) && !pb.isRealPhoto(null) && !pb.isRealPhoto({ blob_data: new Blob([]) }))
  } else check('photo-bytes.ts exists', false)

  say('\n5. Words-only for sync, and the size limit')
  await db.image_blobs.clear()
  await db.image_blobs.add(row('small', small) as any)
  await db.image_blobs.add(row('big', big) as any)
  const words = JSON.parse(await (exportAllData as any)(undefined, { photos: false }))
  check('photos: false sends no pictures', words.image_blobs.length === 0)
  check('...and does not claim any were left out', words.photos_left_out === undefined)
  const tight = JSON.parse(await (exportAllData as any)(undefined, { maxPhotoBytes: 1000 }))
  check('too many pictures: keeps what fits and counts the rest', tight.image_blobs.length === 1 && tight.photos_left_out === 1)
  check('...and the words are still all there', Array.isArray(tight.daily_data) && Array.isArray(tight.user_tags))

  say('\n6. Deleting Garage evidence on one device')
  const entry = (deleted: boolean, at: string) => ({
    date: '2026-05-06', category: 'user', subcategory: 'gaslight-garage-e1',
    content: JSON.stringify(deleted ? { id: 'e1', imageKeys: [] } : { id: 'e1', title: 'made up', imageKeys: ['small'] }),
    metadata: { created_at: at, updated_at: at, ...(deleted ? { deleted_at: at } : {}) },
  })
  const incoming = (r: any) => JSON.stringify({ version: '1.1', daily_data: [r] })
  const rowsNow = async () => (await db.daily_data.toArray()).filter(r => r.subcategory === 'gaslight-garage-e1')
  await db.image_blobs.clear()
  await db.image_blobs.add(row('small', small) as any)
  await db.image_blobs.add(row('other', small) as any)
  await importData(incoming(entry(false, '2026-05-06T10:00:00.000Z')))
  check('(the entry is here to begin with)', (await rowsNow()).length === 1)
  await importData(incoming(entry(true, '2026-05-06T11:00:00.000Z')))
  check('a newer delete removes the entry here', (await rowsNow()).length === 0)
  check('...and its photo', (await rowsFor('small')).length === 0)
  check('...and nobody else\'s photo', (await rowsFor('other')).length === 1)
  // This device deleted it; the other device still has the live copy.
  await db.daily_data.add(entry(true, '2026-05-06T11:00:00.000Z') as any)
  await importData(incoming(entry(false, '2026-05-06T10:00:00.000Z')))
  const after = await rowsNow()
  check('a deleted entry does not come back from the other device', after.length === 1 && !!after[0].metadata?.deleted_at)

  say('\n7. Two different old entries that share one name')
  const old = (id: string, deleted: boolean, at: string) => ({
    date: '2026-05-05', category: 'user', subcategory: 'gaslight-garage',
    content: JSON.stringify({ id, title: deleted ? '' : id, imageKeys: deleted ? [] : ['other'] }),
    metadata: { created_at: at, updated_at: at, ...(deleted ? { deleted_at: at } : {}) },
  })
  const oldRows = async () => (await db.daily_data.toArray()).filter(r => r.subcategory === 'gaslight-garage')
  await importData(incoming(old('desktop-one', false, '2026-05-05T10:00:00.000Z')))
  await importData(incoming(old('phone-one', true, '2026-05-05T11:00:00.000Z')))
  check('deleting the phone\'s entry leaves the desktop\'s different one alone', (await oldRows()).length === 1)
  check('...and its photo', (await rowsFor('other')).length === 1)
  await importData(incoming(old('desktop-one', true, '2026-05-05T12:00:00.000Z')))
  check('deleting that very entry still works', (await oldRows()).length === 0 && (await rowsFor('other')).length === 0)

  say('\n8. Evidence for the printed report')
  const list = evidenceFromRows([
    { ...entry(false, 'x') }, { ...entry(true, 'x'), subcategory: 'gaslight-garage-e2' },
    { subcategory: 'gaslight-garage-e3', content: '{broken' }, { subcategory: 'demographics', content: '{"id":"no"}' },
  ])
  check('live entries only: no deleted, broken or unrelated rows', list.length === 1 && list[0].id === 'e1')
  const tall = fitPhoto(1200, 1600, 520, 420), tiny = fitPhoto(100, 50, 520, 420)
  check('a tall photo keeps its shape and fits', Math.abs(tall.w / tall.h - 0.75) < 0.001 && tall.h <= 420 && tall.w <= 520)
  check('a tiny photo is not blown up', tiny.w === 100 && tiny.h === 50)

  say('\n8b. Pattern history travels in a backup too')
  const run = (day: number, results: string) => ({
    run_at: `2026-04-0${day}T10:00:00.000Z`, window_days: 90, insight_count: 1, high_priority_count: 0,
    snapshot_json: JSON.stringify({ v1: results }), summary: '1 insight (0 high-priority)', is_auto: false,
  })
  const runsNow = async () => (await db.pattern_snapshots.orderBy('run_at').toArray()).map(r => JSON.parse(r.snapshot_json).v1)
  await db.pattern_snapshots.bulkAdd([run(1, 'first'), run(2, 'second')] as any)
  const withRuns = await exportAllData()
  await db.pattern_snapshots.clear()
  await importData(withRuns)
  check('both runs come back, results and all', JSON.stringify(await runsNow()) === '["first","second"]', JSON.stringify(await runsNow()))
  await importData(withRuns)
  check('restoring again makes no second copy', (await runsNow()).length === 2)
  await db.pattern_snapshots.clear()
  await db.pattern_snapshots.add(run(1, 'already here') as any)
  await importData(withRuns)
  check('a run already here is left alone, and the missing one is added', JSON.stringify(await runsNow()) === '["already here","second"]')
  check('sync does not carry them', JSON.parse(await (exportAllData as any)(undefined, { photos: false })).pattern_snapshots === undefined)
  const packTight = await packPatternHistory(getDB(), run(2, 'second').snapshot_json.length)
  check('too much history: keeps the newest and counts the rest', packTight.leftOut === 1 && packTight.runs[0].run_at.startsWith('2026-04-02'))
  check('...and the backup message says so', /oldest pattern analysis didn't fit/.test(leftOutNote('{"pattern_runs_left_out":1}')) && leftOutNote('{}') === '')
  const refused = await importData(JSON.stringify({ pattern_snapshots: [{ run_at: 5 }] })).then(() => false, () => true)
  check('a damaged run is refused before anything is written', refused && (await runsNow()).length === 2)

  say('\n9. Somebody else unlocks while a sync is still arriving')
  const first = getDB()
  const lots = JSON.stringify({ version: '1.1', daily_data: Array.from({ length: 60 }, (_, i) => ({
    date: '2026-06-01', category: 'user', subcategory: `synced-${i}`, content: 'for the first person',
    metadata: { created_at: '2026-06-01T10:00:00.000Z', updated_at: '2026-06-01T10:00:00.000Z' } })),
    image_blobs: [JSON.parse(backup).image_blobs[0]] })
  const slow = importData(lots, first).then(() => 'finished', () => 'stopped')
  await new Promise(r => setTimeout(r, 5))
  closeDB()
  await deriveSession('zq-the-second-person')
  await initializeDatabase(await namespaceForPin('zq-the-second-person'))
  const how = await slow
  check('the second person gets none of it', (await db.daily_data.toArray()).filter(r => r.subcategory.startsWith('synced-')).length === 0 && (await db.image_blobs.count()) === 0, how)
  check('and it stops with an error, not a "done"', how === 'stopped', how)
  const late = await importData(lots, first).then(() => 'finished', () => 'stopped')
  check('a sync answer that arrives after the switch is refused', late === 'stopped' && (await db.daily_data.toArray()).filter(r => r.subcategory.startsWith('synced-')).length === 0, late)

  say(`\n${failed === 0 ? '✅ photo-bytes goldens passed' : `❌ photo-bytes goldens: ${failed} FAILED`}`)
  process.exit(failed === 0 ? 0 : 1)
}
main().catch(e => { say('photo-bytes goldens crashed:', e); process.exit(1) })
