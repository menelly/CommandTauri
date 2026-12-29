/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * photo-sync.ts: pictures follow their entries between paired devices.
 *
 * Why it's separate from the normal sync: the normal sync sends every entry in one
 * go, with a size limit and a 30 second clock. A dozen phone photos in there would
 * break the syncing of the words too. So the words go first, and then the pictures
 * go a few at a time.
 *
 * Whoever started the sync does all the asking, so only that one direction has to work:
 *   1. offer  "these are the pictures my entries use"  → "I want these; here are mine"
 *   2. put    a few pictures the other side wanted, repeated until done
 *   3. get    a few pictures I want, repeated until done
 *
 * A device wants a picture only when one of ITS OWN live entries mentions it and it has
 * no real copy. So a deleted entry's picture doesn't come back, carousel pictures stay
 * home, and the empty boxes older versions left behind get their picture at last.
 */

import { invoke } from '@tauri-apps/api/core'
import { getDB } from './database/dexie-db'
import { importPackedPhotos, isRealPhoto, packPhoto, type PackedPhoto } from './database/photo-bytes'

/** About this many bytes of pictures per message (one bigger picture travels alone). */
export const BATCH_BYTES = 6 * 1024 * 1024
/** The other side stops reading at 32 MB, and pictures grow by a third on the way. */
export const BIGGEST_PHOTO = 22 * 1024 * 1024

/** Fired on the window when pictures were saved, so an open page can show them. */
export const PHOTOS_ARRIVED = 'chaos:photos-arrived'

/** Where the pictures and entries live. The tests bring two pretend ones. */
export interface PhotoStore {
  /** Everything the live entries say, as one long text. */
  entriesText(): Promise<string>
  photos(): Promise<any[]>
  save(list: PackedPhoto[]): Promise<{ added: number; healed: number; skipped: number }>
}

/** This device, for the person who's unlocked right now. Made once per conversation and held: if somebody
 *  else unlocks halfway, it fails instead of reading from or saving into their profile. */
export function thisDevice(db = getDB()): PhotoStore {
  return {
    // toArray first, filter after: a filter inside the query can't read encrypted rows.
    entriesText: async () =>
      (await db.daily_data.toArray())
        .filter(r => !r.metadata?.deleted_at)
        .map(r => JSON.stringify([r.content, r.images]))
        .join('\n'),
    photos: () => db.image_blobs.toArray(),
    save: list => importPackedPhotos(list, db),
  }
}

type Sizes = Record<string, number>
type Question =
  | { ask: 'offer'; have: Sizes }
  | { ask: 'put'; photos: PackedPhoto[] }
  | { ask: 'get'; keys: string[] }

const sizeOf = (row: any): number => row.blob_data.size

/** The real pictures here that a live entry uses. */
async function usedPhotos(store: PhotoStore): Promise<Map<string, any>> {
  const real = (await store.photos()).filter(isRealPhoto)
  if (!real.length) return new Map()
  const text = await store.entriesText()
  return new Map(real.filter(r => text.includes(r.blob_key)).map(r => [r.blob_key, r]))
}

/** Which of these do my live entries mention, that I have no real picture for? */
async function wanted(store: PhotoStore, keys: string[]): Promise<string[]> {
  if (!keys.length) return []
  const here = new Set((await store.photos()).filter(isRealPhoto).map(r => r.blob_key))
  const missing = keys.filter(k => k && !here.has(k))
  if (!missing.length) return []
  const text = await store.entriesText()
  return missing.filter(k => text.includes(k))
}

/** Split into messages of a sensible size. */
export function intoBatches(keys: string[], sizes: Sizes): string[][] {
  const out: string[][] = []
  let room = 0
  for (const k of keys) {
    const size = sizes[k] || 0
    if (!out.length || size > room) { out.push([]); room = BATCH_BYTES }
    out[out.length - 1].push(k)
    room -= size
  }
  return out
}

/** Answer the other device. Only ever hands out pictures an entry uses, only ever saves ones we want. */
export async function answerPhotoQuestion(raw: string, store: PhotoStore = thisDevice()): Promise<{ reply: string; saved: number }> {
  const q = JSON.parse(raw) as Question
  if (q.ask === 'offer') {
    const mine = await usedPhotos(store)
    const have: Sizes = Object.fromEntries([...mine].map(([k, r]) => [k, sizeOf(r)]))
    return { reply: JSON.stringify({ want: await wanted(store, Object.keys(q.have || {})), have }), saved: 0 }
  }
  if (q.ask === 'put') {
    const ok = new Set(await wanted(store, q.photos.map(p => p.blob_key)))
    const n = await store.save(q.photos.filter(p => ok.has(p.blob_key)))
    return { reply: JSON.stringify({ saved: n.added + n.healed }), saved: n.added + n.healed }
  }
  if (q.ask === 'get') {
    const mine = await usedPhotos(store)
    const photos = await Promise.all(q.keys.filter(k => mine.has(k)).map(k => packPhoto(mine.get(k))))
    return { reply: JSON.stringify({ photos }), saved: 0 }
  }
  throw new Error('unknown photo question')
}

export interface PhotoSyncResult {
  sent: number
  received: number
  /** Pictures too big to travel. */
  tooBig: number
  /** Wanted, but didn't arrive this time. The next sync asks again. */
  missed: number
  /** Why it stopped early, if it did. */
  problem?: 'old_app' | 'asleep' | 'unreachable' | 'other'
}

type Reply = { success: boolean; reason: string; data: string | null }
export type SendToPeer = (question: string) => Promise<Reply>

/** The whole conversation, from the side that started the sync. Never throws: words are already synced by now. */
export async function exchangePhotos(send: SendToPeer, store: PhotoStore = thisDevice()): Promise<PhotoSyncResult> {
  const out: PhotoSyncResult = { sent: 0, received: 0, tooBig: 0, missed: 0 }
  let left = 0
  const ask = async (q: Question): Promise<any> => {
    const r = await send(JSON.stringify(q))
    if (!r.success || !r.data) throw new Error(r.reason)
    return JSON.parse(r.data)
  }
  try {
    const mine = await usedPhotos(store)
    const mySizes: Sizes = Object.fromEntries([...mine].map(([k, r]) => [k, sizeOf(r)]))
    const offer = await ask({ ask: 'offer', have: mySizes })
    const theirs: Sizes = offer.have || {}

    const give = (offer.want as string[]).filter(k => mine.has(k))
    const take = await wanted(store, Object.keys(theirs))
    const fits = (sizes: Sizes) => (k: string) => sizes[k] <= BIGGEST_PHOTO
    const giveNow = give.filter(fits(mySizes)), takeNow = take.filter(fits(theirs))
    out.tooBig = give.length + take.length - giveNow.length - takeNow.length
    left = giveNow.length + takeNow.length

    for (const batch of intoBatches(giveNow, mySizes)) {
      const photos = await Promise.all(batch.map(k => packPhoto(mine.get(k))))
      out.sent += (await ask({ ask: 'put', photos })).saved
    }
    for (const batch of intoBatches(takeNow, theirs)) {
      const n = await store.save((await ask({ ask: 'get', keys: batch })).photos)
      out.received += n.added + n.healed
    }
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    out.problem = why === 'old_app' || why === 'asleep' || why === 'unreachable' ? why : 'other'
    console.warn('[photo-sync] stopped early:', why)
  }
  out.missed = Math.max(0, left - out.sent - out.received)
  return out
}

/** Pictures to and from one paired device. Call it after the words have synced. */
export async function syncPhotosWithPeer(peerId: string, pin: string, db = getDB()): Promise<PhotoSyncResult> {
  const result = await exchangePhotos(async question => {
    try {
      return await invoke<Reply>('sync_photos_to_peer', { peerId, pin, data: question })
    } catch (err) {
      return { success: false, reason: String(err), data: null }
    }
  }, thisDevice(db))
  if (result.received) window.dispatchEvent(new Event(PHOTOS_ARRIVED))
  return result
}

/** The other device asked something (`chaos:photos-request`). `settle` finishes saving any words that came first. */
export async function handlePhotoRequest(id: number, pin: string, settle: () => Promise<void>): Promise<number> {
  const here = thisDevice()
  const question = await invoke<string | null>('sync_take_photo_request', { id, pin })
  if (question === null) return 0
  try {
    await settle()
    const { reply, saved } = await answerPhotoQuestion(question, here)
    await invoke('sync_answer_photo_request', { id, ok: true, data: reply })
    if (saved) window.dispatchEvent(new Event(PHOTOS_ARRIVED))
    return saved
  } catch (err) {
    await invoke('sync_answer_photo_request', { id, ok: false, data: err instanceof Error ? err.message : String(err) }).catch(() => {})
    return 0
  }
}

const photos = (n: number) => `${n} photo${n === 1 ? '' : 's'}`

/** One plain sentence for the "Synced" notice. Empty when there was nothing to say. */
export function describePhotoSync(r: PhotoSyncResult | undefined, peerName: string): string {
  if (!r) return ''
  const said: string[] = []
  if (r.sent) said.push(`${photos(r.sent)} sent.`)
  if (r.received) said.push(`${photos(r.received)} received.`)
  if (r.tooBig) said.push(`${photos(r.tooBig)} too big to send (over 22 MB).`)
  if (r.problem === 'old_app') said.push(`Photos need the newest version on ${peerName} too.`)
  else if (r.problem === 'asleep') said.push(`Photos didn't go: open and unlock Chaos Command on ${peerName}, then sync again.`)
  else if (r.missed) said.push(`${photos(r.missed)} didn't make it. Sync again to get the rest.`)
  else if (r.problem) said.push('Photos didn\'t go this time. Sync again to retry.')
  return said.join(' ')
}
