/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📬 tap-envelope.ts: makes the mailbox key pair, and opens what the buttons sealed.
 *
 * The sealing half is src-tauri/android-widget/…/TapSealer.kt. Both use only standard parts:
 * a fresh AES-256-GCM key per tap, locked with RSA-OAEP (SHA-256, 3072 bits).
 *
 *   envelope = 1 byte format · 384 bytes locked key · 12 bytes iv · 272 bytes sealed letter
 *
 * Change one half, change both, then run `node scripts/widget-crosscheck.mjs`.
 */

const FORMAT = 1
const RSA_BYTES = 384
const IV_BYTES = 12
export const ENVELOPE_BYTES = 1 + RSA_BYTES + IV_BYTES + 256 + 16

const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' } as const

export type Tap =
  | { kind: 'check'; id: string; day: string; at: number }
  | { kind: 'numbers'; id: string; day: string; at: number; body: number; mind: number; saw: { body: number; mind: number } | null }

const toBase64 = (b: ArrayBuffer): string => btoa(Array.from(new Uint8Array(b), c => String.fromCharCode(c)).join(''))
const fromBase64 = (s: string): Uint8Array => Uint8Array.from(atob(s), c => c.charCodeAt(0))

/** A random mailbox id. Not made from the PIN or the profile, and a different length, on purpose. */
export function newMailboxId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('')
}

/** `publicKey` goes to the buttons. `privateKey` only ever goes into the encrypted database. */
export async function newMailboxKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: RSA_BYTES * 8, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt'])
  return {
    publicKey: toBase64(await crypto.subtle.exportKey('spki', pair.publicKey)),
    privateKey: toBase64(await crypto.subtle.exportKey('pkcs8', pair.privateKey)),
  }
}

export const loadPrivateKey = (privateKey: string): Promise<CryptoKey> =>
  crypto.subtle.importKey('pkcs8', fromBase64(privateKey), RSA, false, ['decrypt'])

/** Opens one envelope. null = damaged, sealed for somebody else, or not a tap at all. */
export async function openTap(envelope: string, mailbox: string, key: CryptoKey): Promise<Tap | null> {
  try {
    const bytes = fromBase64(envelope)
    if (bytes.length !== ENVELOPE_BYTES || bytes[0] !== FORMAT) return null
    const lockedKey = bytes.slice(1, 1 + RSA_BYTES)
    const iv = bytes.slice(1 + RSA_BYTES, 1 + RSA_BYTES + IV_BYTES)
    const sealed = bytes.slice(1 + RSA_BYTES + IV_BYTES)
    const tapKey = await crypto.subtle.decrypt(RSA, key, lockedKey)
    const aes = await crypto.subtle.importKey('raw', tapKey, 'AES-GCM', false, ['decrypt'])
    const letter = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`home-buttons-tap-v1:${mailbox}`) }, aes, sealed)
    return readTap(JSON.parse(new TextDecoder().decode(letter)))
  } catch {
    return null
  }
}

/** Is it really a day on the calendar? "2026-02-30" isn't. */
function isDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const d = new Date(`${day}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(day)
}
const isScore = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= -10 && (n as number) <= 10

function readTap(j: any): Tap | null {
  if (j?.v !== 1 || !/^[0-9a-f]{32}$/.test(String(j.id)) || !isDay(j.day)) return null
  if (!Number.isFinite(j.at) || Number.isNaN(new Date(j.at).getTime())) return null
  if (j.kind === 'check') return { kind: 'check', id: j.id, day: j.day, at: j.at }
  if (j.kind === 'numbers' && isScore(j.body) && isScore(j.mind))
    return {
      kind: 'numbers', id: j.id, day: j.day, at: j.at, body: j.body, mind: j.mind,
      saw: isScore(j.sawBody) && isScore(j.sawMind) ? { body: j.sawBody, mind: j.sawMind } : null,
    }
  return null
}
