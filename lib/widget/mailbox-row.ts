/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔐 mailbox-row.ts: where the key that opens the taps lives. One row inside the PIN-encrypted
 * profile, and it only exists while the home screen buttons are switched on.
 *
 * One row: date 2000-01-01 · category 'user' · subcategory 'home-buttons'. A second one,
 * 'home-buttons-questions', holds numbers picked on the home screen that are waiting for an answer. A
 * third, 'home-buttons-places', holds what somebody's own buttons open.
 * None of them ever leaves this phone: exports and sync skip them, imports refuse them (migration-helper.ts), and
 * an AI helper can't see them (mcp-bridge.ts). Same arrangement as the Nightscout token.
 *
 * Takes the database as a parameter and imports nothing, because dexie-db.ts itself uses this.
 */
import type { ChaosCommandCenterDB } from '../database/dexie-db'

const MAILBOX = 'home-buttons'
const QUESTIONS = 'home-buttons-questions'
const PLACES = 'home-buttons-places'

/** Is this one of the rows that only make sense on this phone? Exports, sync, imports and AI access skip them. */
export const isHomeButtonsRow = (subcategory: unknown): boolean => subcategory === MAILBOX || subcategory === QUESTIONS || subcategory === PLACES

export interface MailboxRow {
  /** the mailbox's own random id */
  box: string
  privateKey: string
  /** ids of taps already filed, so the same one can never count twice */
  filed: string[]
}

/** Numbers picked on the home screen for a day that already had others. Nothing is replaced until somebody answers. */
export interface WaitingPick { physical: number; mental: number; at: string }
export type Questions = Record<string, WaitingPick>

/** What somebody's own buttons open, by number. Only ever in here: the home screen just knows "number 2". */
export interface Place { kind: 'tracker' | 'routine'; id: string }
export type Places = Partial<Record<1 | 2 | 3, Place>>

const find = (db: ChaosCommandCenterDB, subcategory: string) =>
  db.daily_data.where('[date+category+subcategory]').equals(['2000-01-01', 'user', subcategory]).first()

async function save(db: ChaosCommandCenterDB, subcategory: string, content: unknown): Promise<void> {
  const now = new Date().toISOString()
  const row = await find(db, subcategory)
  if (row?.id != null) {
    await db.daily_data.update(row.id, { content, metadata: { ...row.metadata!, updated_at: now } })
  } else {
    await db.daily_data.add({
      date: '2000-01-01', category: 'user', subcategory, content, tags: [],
      metadata: { created_at: now, updated_at: now, user_id: 'default-user', version: 1 },
    })
  }
}

/** Really gone, not just hidden. */
async function forget(db: ChaosCommandCenterDB, subcategory: string): Promise<void> {
  const row = await find(db, subcategory)
  if (row?.id != null) await db.daily_data.delete(row.id)
}

/** null = the buttons are off for this profile. Throws if it's there but can't be read. */
export const readMailboxRow = async (db: ChaosCommandCenterDB): Promise<MailboxRow | null> =>
  ((await find(db, MAILBOX))?.content as MailboxRow | undefined) ?? null
export const saveMailboxRow = (db: ChaosCommandCenterDB, content: MailboxRow) => save(db, MAILBOX, content)
export const forgetMailboxRow = (db: ChaosCommandCenterDB) => forget(db, MAILBOX)

export const readQuestions = async (db: ChaosCommandCenterDB): Promise<Questions> =>
  ((await find(db, QUESTIONS))?.content as Questions | undefined) ?? {}
/** An empty list leaves no row behind. */
export const saveQuestions = (db: ChaosCommandCenterDB, questions: Questions): Promise<void> =>
  Object.keys(questions).length ? save(db, QUESTIONS, questions) : forget(db, QUESTIONS)

export const readPlaces = async (db: ChaosCommandCenterDB): Promise<Places> =>
  ((await find(db, PLACES))?.content as Places | undefined) ?? {}
/** An empty list leaves no row behind. */
export const savePlaces = (db: ChaosCommandCenterDB, places: Places): Promise<void> =>
  Object.keys(places).length ? save(db, PLACES, places) : forget(db, PLACES)
