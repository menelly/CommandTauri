/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔐 mailbox-row.ts: where the key that opens the taps lives. One row inside the PIN-encrypted
 * profile, and it only exists while the home screen buttons are switched on.
 *
 * One row: date 2000-01-01 · category 'user' · subcategory 'home-buttons'.
 * It never leaves this phone: exports and sync skip it, imports refuse it (migration-helper.ts), and
 * an AI helper can't see it (mcp-bridge.ts). Same arrangement as the Nightscout token.
 *
 * Takes the database as a parameter and imports nothing, because dexie-db.ts itself uses this.
 */
import type { ChaosCommandCenterDB } from '../database/dexie-db'

export const HOME_BUTTONS_SUBCATEGORY = 'home-buttons'
const KEY: [string, string, string] = ['2000-01-01', 'user', HOME_BUTTONS_SUBCATEGORY]

export interface MailboxRow {
  /** the mailbox's own random id */
  box: string
  privateKey: string
  /** ids of taps already filed, so the same one can never count twice */
  filed: string[]
}

const find = (db: ChaosCommandCenterDB) =>
  db.daily_data.where('[date+category+subcategory]').equals(KEY).first()

/** null = the buttons are off for this profile. Throws if it's there but can't be read. */
export async function readMailboxRow(db: ChaosCommandCenterDB): Promise<MailboxRow | null> {
  const row = await find(db)
  return row ? (row.content as MailboxRow) : null
}

export async function saveMailboxRow(db: ChaosCommandCenterDB, content: MailboxRow): Promise<void> {
  const now = new Date().toISOString()
  const row = await find(db)
  if (row?.id != null) {
    await db.daily_data.update(row.id, { content, metadata: { ...row.metadata!, updated_at: now } })
  } else {
    await db.daily_data.add({
      date: KEY[0], category: KEY[1], subcategory: KEY[2], content, tags: [],
      metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
    })
  }
}

/** Really gone, not just hidden. */
export async function forgetMailboxRow(db: ChaosCommandCenterDB): Promise<void> {
  const row = await find(db)
  if (row?.id != null) await db.daily_data.delete(row.id)
}
