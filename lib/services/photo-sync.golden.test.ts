/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🧪 Golden suite: two pretend devices, and pictures that follow their entries.
 * ALL DATA HERE IS FAKE. Run: npm test
 */
import { BATCH_BYTES, BIGGEST_PHOTO, PhotoStore, SendToPeer, answerPhotoQuestion, describePhotoSync, exchangePhotos, intoBatches } from '../photo-sync'

let pass = 0, fail = 0
const check = (cond: boolean, label: string) => { if (cond) { pass++; console.log(`  ✓ ${label}`) } else { fail++; console.log(`  ✗ FAIL: ${label}`) } }

const pic = (key: string, text: string, size?: number) =>
  ({ blob_key: key, mime_type: 'image/png', blob_data: size ? { size, arrayBuffer: async () => new TextEncoder().encode(text).buffer } : new Blob([text]) })
const husk = (key: string) => ({ blob_key: key, blob_data: {} })

function device(entries: string[], photos: any[]) {
  const d = {
    entries, rows: photos,
    entriesText: async () => d.entries.join('\n'),
    photos: async () => d.rows,
    save: async (list: any[]) => {
      let added = 0
      for (const p of list) {
        d.rows = d.rows.filter(r => r.blob_key !== p.blob_key)
        d.rows.push(pic(p.blob_key, atob(p.data_base64))); added++
      }
      return { added, healed: 0, skipped: 0 }
    },
    see: async (key: string) => { const r = d.rows.find(x => x.blob_key === key); return r?.blob_data?.arrayBuffer ? new TextDecoder().decode(await r.blob_data.arrayBuffer()) : null },
  }
  return d satisfies PhotoStore & Record<string, any>
}
const wire = (to: PhotoStore, log: string[] = []): SendToPeer => async q => {
  log.push(JSON.parse(q).ask)
  return { success: true, reason: 'ok', data: (await answerPhotoQuestion(q, to)).reply }
}

async function main() {
  console.log('\n📷 photo sync')
  {
    const phone = device(['entry p1'], [pic('p1', 'rash')]), pc = device(['entry p1'], [])
    const r = await exchangePhotos(wire(pc), phone)
    check(r.sent === 1 && await pc.see('p1') === 'rash', 'phone starts: its photo lands on the desktop, whole')
    const log: string[] = []
    const again = await exchangePhotos(wire(pc, log), phone)
    check(again.sent === 0 && log.join() === 'offer', 'syncing again sends nothing twice')
  }
  {
    const phone = device(['entry p1'], [pic('p1', 'rash')]), pc = device(['entry p1'], [])
    const r = await exchangePhotos(wire(phone), pc)
    check(r.received === 1 && await pc.see('p1') === 'rash', 'desktop starts: it fetches the phone photo too')
  }
  {
    const a = device(['x a1 b1'], [pic('a1', 'A')]), b = device(['x a1 b1'], [pic('b1', 'B')])
    const r = await exchangePhotos(wire(b), a)
    check(r.sent === 1 && r.received === 1 && await a.see('b1') === 'B' && await b.see('a1') === 'A', 'both ways in one sync')
  }
  {
    const phone = device(['entry p1'], [pic('p1', 'rash')]), pc = device(['entry p1'], [husk('p1')])
    await exchangePhotos(wire(pc), phone)
    check(await pc.see('p1') === 'rash', 'an empty box left by an older version gets its picture')
    const phone2 = device(['entry p1'], [husk('p1')]), pc2 = device(['entry p1'], [pic('p1', 'real')])
    const r = await exchangePhotos(wire(pc2), phone2)
    check(r.sent === 0 && await pc2.see('p1') === 'real', 'an empty box is never offered over a real picture')
  }
  {
    const phone = device(['entry p1'], [pic('p1', 'deleted on the pc')]), pc = device(['other things'], [])
    const r = await exchangePhotos(wire(pc), phone)
    check(r.sent === 0 && pc.rows.length === 0, "a picture whose entry is gone doesn't come back")
    const pushy = await answerPhotoQuestion(JSON.stringify({ ask: 'put', photos: [{ blob_key: 'p1', data_base64: btoa('x') }] }), pc)
    check(pushy.saved === 0 && pc.rows.length === 0, "not even when it's pushed at us")
  }
  {
    const phone = device(['entry p1'], [pic('p1', 'x'), pic('carousel-1', 'my cat')]), log: string[] = []
    const got = JSON.parse((await answerPhotoQuestion(JSON.stringify({ ask: 'offer', have: {} }), phone)).reply)
    check(Object.keys(got.have).join() === 'p1', 'a picture no entry uses is never listed')
    const sneaky = JSON.parse((await answerPhotoQuestion(JSON.stringify({ ask: 'get', keys: ['carousel-1'] }), phone)).reply)
    check(sneaky.photos.length === 0 && log.length === 0, 'and never handed out by name')
  }
  {
    const MB = 1024 * 1024
    check(JSON.stringify(intoBatches(['a', 'b', 'c', 'd'], { a: 4 * MB, b: 4 * MB, c: 1 * MB, d: 9 * MB })) === '[["a"],["b","c"],["d"]]', 'a few at a time; a big one travels alone')
    check(BIGGEST_PHOTO * 4 / 3 < 32 * MB && BATCH_BYTES < BIGGEST_PHOTO, 'the biggest photo still fits through the door')
    const phone = device(['big small'], [pic('big', 'x', BIGGEST_PHOTO + 1), pic('small', 's')]), pc = device(['big small'], [])
    const r = await exchangePhotos(wire(pc), phone)
    check(r.tooBig === 1 && r.sent === 1 && r.missed === 0, 'a giant one is counted out loud, the rest still go')
    check(describePhotoSync(r, 'PC') === '1 photo sent. 1 photo too big to send (over 22 MB).', 'and said in plain words')
  }
  {
    const phone = device(['a b'], [pic('a', 'A', 5e6), pic('b', 'B', 5e6)]), pc = device(['a b'], [])
    let n = 0
    const good = wire(pc)
    const r = await exchangePhotos(async q => ++n === 3 ? { success: false, reason: 'unreachable', data: null } : good(q), phone)
    check(r.sent === 1 && r.missed === 1 && r.problem === 'unreachable', 'wifi drops halfway: says what is missing')
    const r2 = await exchangePhotos(good, phone)
    check(r2.sent === 1 && pc.rows.length === 2, 'the next sync brings only the rest')
  }
  {
    const no = (reason: string): SendToPeer => async () => ({ success: false, reason, data: null })
    const phone = device(['p1'], [pic('p1', 'x')])
    check(describePhotoSync(await exchangePhotos(no('old_app'), phone), 'PC') === 'Photos need the newest version on PC too.', 'an older app on the other side: says so')
    check(/open and unlock/.test(describePhotoSync(await exchangePhotos(no('asleep'), phone), 'PC')), 'a locked app on the other side: says so')
    check(describePhotoSync({ sent: 0, received: 0, tooBig: 0, missed: 0 }, 'PC') === '', 'nothing to say = says nothing')
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
void main()
