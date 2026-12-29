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
 * IndexedDB, not in a phone's browser.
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

import { deriveSession, namespaceForPin } from '../database/session-crypto'
import { db, initializeDatabase } from '../database/dexie-db'
import { exportAllData, importData } from '../database/migration-helper'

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

  say(`\n${failed === 0 ? '✅ photo-bytes goldens passed' : `❌ photo-bytes goldens: ${failed} FAILED`}`)
  process.exit(failed === 0 ? 0 : 1)
}
main().catch(e => { say('photo-bytes goldens crashed:', e); process.exit(1) })
