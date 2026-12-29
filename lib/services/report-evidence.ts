/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * report-evidence.ts: Gaslight Garage evidence, ready to print.
 *
 * Ren, 2026-12-29: "printing from the desktop doesn't get phone photos." Once the
 * photos travel, they need somewhere to land on paper. This reads the Garage and
 * turns each photo into something a PDF can hold.
 *
 * 🔒 Nothing here is ever chosen for the person. A Garage entry can be ABOUT the
 * doctor who is getting the report, so the screen lists them and each one is
 * ticked by hand, every time.
 */

import { db } from '../database/dexie-db'
import { isRealPhoto } from '../database/photo-bytes'

export interface EvidencePhoto { dataUrl: string; width: number; height: number }
export interface EvidenceForReport {
  id: string
  date: string
  title: string
  description?: string
  provider?: string
  photos: EvidencePhoto[]
  /** Plain sentences about anything that couldn't be printed. */
  notes: string[]
}
export interface EvidenceChoice { id: string; date: string; title: string; description?: string; provider?: string; imageKeys: string[] }

/** Every live Garage entry in these rows, newest first. Deleted ones and unreadable ones are left out. */
export function evidenceFromRows(rows: any[]): EvidenceChoice[] {
  const out: EvidenceChoice[] = []
  for (const r of rows || []) {
    const sub = String(r?.subcategory || '')
    if (r?.metadata?.deleted_at || !(sub === 'gaslight-garage' || sub.startsWith('gaslight-garage-'))) continue
    try {
      const c = typeof r.content === 'string' ? JSON.parse(r.content) : r.content
      if (!c?.id) continue
      out.push({
        id: String(c.id), date: String(c.date || r.date || ''), title: String(c.title || 'Untitled'),
        description: c.description || undefined, provider: c.provider || undefined,
        imageKeys: Array.isArray(c.imageKeys) ? c.imageKeys : [],
      })
    } catch { /* a row we can't read shouldn't stop the report */ }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

/** Long edge of a printed photo, in pixels. Sharp on paper without a 100 MB PDF. */
const PRINT_EDGE = 1600

/** Any picture this device can show → an upright JPEG of a sensible size. */
async function toPrintable(blob: Blob): Promise<EvidencePhoto> {
  const url = URL.createObjectURL(blob)
  try {
    // An <img> turns phone photos the right way up on its own.
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const el = new Image()
      el.onload = () => ok(el)
      el.onerror = () => no(new Error('this device cannot open that picture'))
      el.src = url
    })
    const shrink = Math.min(1, PRINT_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.max(1, Math.round(img.naturalWidth * shrink))
    const height = Math.max(1, Math.round(img.naturalHeight * shrink))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no canvas')
    ctx.fillStyle = '#ffffff' // see-through pictures print on white, not black
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width, height }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Load the photos for the entries the person ticked. A photo that can't print becomes a sentence, never a crash. */
export async function loadEvidence(chosen: EvidenceChoice[]): Promise<EvidenceForReport[]> {
  const out: EvidenceForReport[] = []
  for (const { imageKeys, ...entry } of chosen) {
    const photos: EvidencePhoto[] = []
    const notes: string[] = []
    let notHere = 0
    for (const key of imageKeys) {
      const row: any = (await db.image_blobs.where('blob_key').equals(key).toArray()).find(isRealPhoto)
      if (!row) { notHere++; continue }
      const name = row.filename || 'attachment'
      if ((row.mime_type || row.blob_data.type) === 'application/pdf') {
        notes.push(`${name} is a PDF, so it has to be printed on its own.`)
        continue
      }
      try { photos.push(await toPrintable(row.blob_data)) }
      catch { notes.push(`${name} could not be printed from this device.`) }
    }
    if (notHere) notes.push(`${notHere} photo${notHere === 1 ? ' is' : 's are'} on another device and not included here.`)
    out.push({ ...entry, photos, notes })
  }
  return out
}

/** The size a photo gets on the page: as big as the box allows, never stretched, never blown up past its own pixels. */
export function fitPhoto(width: number, height: number, maxW: number, maxH: number): { w: number; h: number } {
  const k = Math.min(maxW / width, maxH / height, 1)
  return { w: width * k, h: height * k }
}
