/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * photo-bytes.ts: how a picture leaves this device and arrives as a picture.
 *
 * What went wrong before (found 2026-12-29, after Ren asked why printing from the
 * desktop never had the phone's photos): backups and sync both turn everything
 * into text, and a picture turned straight into text becomes `{}`. An empty box
 * with a label on it. So every backup and every sync carried the photo's NAME and
 * none of the photo. The empty box also got saved on the other side, where it
 * counted as "already have that one", so the real picture would have been skipped.
 *
 * We call that empty box a HUSK. The rules in this file:
 *   - a picture is packed as base64 text plus its type, which survives the trip
 *   - a husk is never packed and never saved
 *   - a husk that's already here gets replaced when the real picture shows up
 *   - a real picture that's already here is never overwritten
 */

import { getDB, type ChaosCommandCenterDB } from './dexie-db'

/** A picture in a form that survives being turned into text (JSON). */
export interface PackedPhoto {
  blob_key: string
  /** The picture itself, as base64 text. */
  data_base64: string
  mime_type: string
  filename?: string
  size: number
  created_at?: string
  linked_records?: string[]
}

/** Is there an actual picture in this row? A husk ({}), nothing, or zero bytes is a no. */
export function isRealPhoto(row: any): boolean {
  const b = row?.blob_data
  // Not `instanceof Blob`: a picture read back from storage can belong to another
  // window's idea of "Blob". Size plus being able to read it is what we need.
  return !!b && typeof b === 'object' && typeof b.arrayBuffer === 'function' && b.size > 0
}

/** Bytes to base64, in slices, because one giant call runs out of room on a phone. */
function bytesToBase64(bytes: Uint8Array): string {
  const SLICE = 0x8000
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += SLICE) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + SLICE)))
  }
  return btoa(parts.join(''))
}

function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

/** One stored picture, ready to travel. Throws on a husk: check isRealPhoto first. */
export async function packPhoto(row: any): Promise<PackedPhoto> {
  if (!isRealPhoto(row)) throw new Error('packPhoto: there is no picture in this row')
  const bytes = new Uint8Array(await row.blob_data.arrayBuffer())
  return {
    blob_key: row.blob_key,
    data_base64: bytesToBase64(bytes),
    mime_type: row.mime_type || row.blob_data.type || 'application/octet-stream',
    ...(row.filename ? { filename: row.filename } : {}),
    size: bytes.length,
    ...(row.created_at ? { created_at: row.created_at } : {}),
    ...(Array.isArray(row.linked_records) ? { linked_records: row.linked_records } : {}),
  }
}

/** A travelled picture back into a storable row, or null if it's empty, damaged or cut short. */
function unpackPhoto(p: any): Record<string, any> | null {
  if (!p || typeof p.blob_key !== 'string' || !p.blob_key) return null
  if (typeof p.data_base64 !== 'string' || !p.data_base64) return null
  let bytes: Uint8Array<ArrayBuffer>
  try { bytes = base64ToBytes(p.data_base64) } catch { return null }
  if (bytes.length === 0) return null
  // The sender wrote down how many bytes it packed. Fewer arriving means half a
  // picture, and half a picture saved would block the whole one later.
  if (typeof p.size === 'number' && p.size !== bytes.length) return null
  const mime = typeof p.mime_type === 'string' && p.mime_type ? p.mime_type : 'application/octet-stream'
  return {
    blob_key: p.blob_key,
    blob_data: new Blob([bytes], { type: mime }),
    mime_type: mime,
    size: bytes.length,
    created_at: typeof p.created_at === 'string' ? p.created_at : new Date().toISOString(),
    ...(typeof p.filename === 'string' ? { filename: p.filename } : {}),
    ...(Array.isArray(p.linked_records) ? { linked_records: p.linked_records } : {}),
  }
}

/**
 * Save travelled pictures.
 *   added   = new here
 *   healed  = there was a husk with that name, and now there's a picture
 *   skipped = already had the real one, or what arrived wasn't a whole picture
 */
export async function importPackedPhotos(
  list: unknown,
  /** Whose device storage. Held by the caller, so a profile switch can't redirect the rest. */
  db: ChaosCommandCenterDB = getDB(),
): Promise<{ added: number; healed: number; skipped: number }> {
  const count = { added: 0, healed: 0, skipped: 0 }
  if (!Array.isArray(list)) return count
  for (const packed of list) {
    const row = unpackPhoto(packed)
    if (!row) { count.skipped++; continue }
    const here = await db.image_blobs.where('blob_key').equals(row.blob_key).toArray()
    if (here.some(isRealPhoto)) { count.skipped++; continue }
    // Add the real one first, then clear out the husks, so a crash in between
    // leaves an extra empty box instead of a missing picture.
    await db.image_blobs.add(row as any)
    for (const husk of here) if (husk.id !== undefined) await db.image_blobs.delete(husk.id)
    if (here.length) count.healed++
    else count.added++
  }
  return count
}
