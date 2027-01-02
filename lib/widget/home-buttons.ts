/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔘 home-buttons.ts: switching the Android home screen buttons on and off, and filing what was tapped.
 *
 * ── THE WHOLE IDEA ──────────────────────────────────────────────────────────
 * The buttons can't open the database and never hold its key or the PIN. While the app is unlocked it
 * makes a key pair: the key that LOCKS goes to the buttons, the key that OPENS stays in the encrypted
 * database. A tap gets sealed and waits. At the next unlock, this file opens it, files it under the
 * day it was tapped, and only once it's safely saved is the sealed copy deleted.
 *
 * ── THE COUNT IS SACRED (see survival-check.ts) ─────────────────────────────
 * Filing adds the same one-row-per-day record the app's own button makes. A day that's already checked
 * stays checked and counts once. Nothing here ever works out, changes or resets the total.
 *
 * Relative imports only, so the plain-node golden tests can load it.
 */
import { getDB, type ChaosCommandCenterDB } from '../database/dexie-db'
import { getNamespaceId, hasSessionKey, isDemoSession } from '../database/session-crypto'
import { shouldPersist } from '../pwa-mode'
import {
  addCheckIfMissing, loadSurvivalState, migrateSurvivalFromLocalStorage, mirrorSurvival, survivalMigrationDone, todayKey,
} from '../survival-check'
import { fileHomeScreenNumbers, numbersFor, writeHomeScreenNumbers } from '../touch-base'
import { homeButtons, type ButtonSettings, type ButtonSize, type ButtonStatus, type ButtonStyle } from './bridge'
import {
  forgetMailboxRow, readMailboxRow, readQuestions, saveMailboxRow, savePlaces, saveQuestions, type MailboxRow, type WaitingPick,
} from './mailbox-row'
import { removeLeftoverMailboxes } from './leftovers'
import { loadPrivateKey, newMailboxId, newMailboxKeys, openTap, type Tap } from './tap-envelope'

/** Could this profile use them at all? Only the Android app, and never the sample profile. */
export const homeButtonsPossible = (): boolean => homeButtons() !== null && !isDemoSession() && shouldPersist()

const STYLES: ButtonStyle[] = ['theme', 'taupe-light', 'taupe-dark', 'taupe-auto']

/** The choices the phone is holding now, filled in with the safe ones where it has none. */
export function settingsOf(status: ButtonStatus | null, colours: Record<string, number>): ButtonSettings {
  return {
    look: status?.look === 'unicorn' ? 'unicorn' : 'plain',
    show: status?.show === true,
    numbers: status?.show === true && status.numbers === true, // never assumed: older choices didn't include them
    clear: status?.clear ?? 0,
    style: STYLES.find(s => s === status?.style) ?? 'theme',
    colours,
  }
}

export interface ButtonsNow { on: boolean; status: ButtonStatus | null }

/** Are they on for the profile that's open? Also tidies up if the phone's half is gone (a new phone, say). */
export async function homeButtonsNow(): Promise<ButtonsNow> {
  const phone = homeButtons()
  if (!phone || !homeButtonsPossible()) return { on: false, status: null }
  const db = getDB()
  const row = await readMailboxRow(db)
  if (!row) return { on: false, status: null }
  const status = await phone.status(row.box)
  if (!status.exists) { await savePlaces(db, {}); await forgetMailboxRow(db); return { on: false, status: null } }
  return { on: true, status }
}

export async function turnOnHomeButtons(settings: ButtonSettings): Promise<void> {
  const phone = homeButtons()
  if (!phone || !homeButtonsPossible()) throw new Error('Home screen buttons are not available here.')
  const db = getDB()
  const ns = getNamespaceId()
  if (!ns || !hasSessionKey()) throw new Error('Unlock your profile first.')
  if ((await homeButtonsNow()).on) return
  const box = newMailboxId()
  const keys = await newMailboxKeys()
  // The opening key is saved FIRST. The other way round, a crash in between could leave taps that
  // nothing can ever open.
  await saveMailboxRow(db, { box, privateKey: keys.privateKey, filed: [] })
  try {
    await phone.setup(box, keys.publicKey, settings)
    if (!(await phone.status(box)).exists) throw new Error('The phone did not save the buttons.')
  } catch (e) {
    await phone.remove(box).catch(() => {})
    await forgetMailboxRow(db)
    throw e
  }
}

/**
 * Off: file what's waiting, then erase everything the buttons kept on the phone, then the key.
 * `left` > 0 means some taps couldn't be filed and nothing was switched off; ask, then pass `anyway`.
 */
export async function turnOffHomeButtons(pin: string | null, anyway = false): Promise<{ left: number }> {
  const phone = homeButtons()
  const db = getDB()
  const row = await readMailboxRow(db)
  if (!phone || !row) return { left: 0 }
  if (!anyway) {
    await syncHomeButtons(pin).catch(() => {})
    const left = (await phone.status(row.box)).waiting ?? 0
    if (left) return { left }
  }
  await phone.remove(row.box)
  await savePlaces(db, {})
  await forgetMailboxRow(db)
  return { left: 0 }
}

// ── filing ──────────────────────────────────────────────────────────────────

/**
 * File one tap. The day's record and the note "this tap is filed" are saved together or not at all, so
 * a crash, a retry, or the same tap arriving twice can't count it twice.
 */
export async function fileTap(db: ChaosCommandCenterDB, tap: Tap): Promise<'filed' | 'already'> {
  return db.transaction('rw', db.daily_data, async () => {
    const row = await readMailboxRow(db)
    if (!row) throw new Error('The home screen buttons are off.')
    if (row.filed.includes(tap.id)) return 'already' as const
    const at = new Date(tap.at).toISOString()
    if (tap.kind === 'check') await addCheckIfMissing(db, tap.day, at)
    else await fileNumbers(db, tap.day, {
      physical: tap.body, mental: tap.mind, at,
      saw: tap.saw && { physical: tap.saw.body, mental: tap.saw.mind },
    })
    const filed: MailboxRow = { ...row, filed: [...row.filed, tap.id] }
    await saveMailboxRow(db, filed)
    return 'filed' as const
  })
}

/** One pick of numbers: filed if that can't lose anything, otherwise kept as a question. The newest pick for a day counts. */
async function fileNumbers(db: ChaosCommandCenterDB, day: string, pick: Parameters<typeof fileHomeScreenNumbers>[2]): Promise<void> {
  const questions = await readQuestions(db)
  const waiting = questions[day]
  if (waiting && Date.parse(waiting.at) >= Date.parse(pick.at)) return
  const outcome = await fileHomeScreenNumbers(db, day, pick)
  if (outcome === 'older') return
  if (outcome === 'clash') questions[day] = { physical: pick.physical, mental: pick.mental, at: pick.at }
  else if (waiting) delete questions[day]
  else return
  await saveQuestions(db, questions)
}

// ── "which should stay?" ────────────────────────────────────────────────────

export interface NumbersQuestion {
  day: string
  /** picked on the home screen */
  home: WaitingPick
  /** already in the app */
  app: { physical: number; mental: number }
}

/** Every clash nobody has answered yet, oldest day first. Ones that solved themselves are put away. */
export async function openNumbersQuestions(): Promise<NumbersQuestion[]> {
  const db = getDB()
  return db.transaction('rw', db.daily_data, async () => {
    const questions = await readQuestions(db)
    const open: NumbersQuestion[] = []
    let solved = false
    for (const day of Object.keys(questions).sort()) {
      const home = questions[day]
      const now = await numbersFor(db, day)
      if (now && (now.physical !== home.physical || now.mental !== home.mental)) {
        open.push({ day, home, app: { physical: now.physical, mental: now.mental } })
        continue
      }
      if (!now) await writeHomeScreenNumbers(db, day, home) // the other answer is gone: nothing left to clash with
      delete questions[day]
      solved = true
    }
    if (solved) await saveQuestions(db, questions)
    return open
  })
}

/**
 * The person chose. false = the day's numbers changed while the question was on the screen, so nothing
 * was done: ask again with what's true now.
 */
export async function answerNumbersQuestion(question: NumbersQuestion, keep: 'home' | 'app'): Promise<boolean> {
  const db = getDB()
  return db.transaction('rw', db.daily_data, async () => {
    const questions = await readQuestions(db)
    const home = questions[question.day]
    const now = await numbersFor(db, question.day)
    if (!home || home.at !== question.home.at) return false
    if (!now || now.physical !== question.app.physical || now.mental !== question.app.mental) return false
    if (keep === 'home') await writeHomeScreenNumbers(db, question.day, home)
    delete questions[question.day]
    await saveQuestions(db, questions)
    return true
  })
}

export interface SyncResult { on: boolean; filed: number; unreadable: number }

let running: Promise<SyncResult> | null = null
let next: Promise<SyncResult> | null = null
/**
 * File waiting taps and refresh the readable copy (if there is one). One at a time. Asked while one is
 * running, it goes once more afterwards, so something saved a moment ago is never left out.
 */
export function syncHomeButtons(pin: string | null): Promise<SyncResult> {
  if (!running) return running = sync(pin).finally(() => { running = null })
  return next ??= running.catch(() => {}).then(() => { next = null; return syncHomeButtons(pin) })
}

async function sync(pin: string | null): Promise<SyncResult> {
  const result: SyncResult = { on: false, filed: 0, unreadable: 0 }
  const phone = homeButtons()
  if (!phone || !homeButtonsPossible() || !hasSessionKey()) return result
  // One person's database from start to finish. Logging out closes it, and then every save below
  // fails, so nothing can land in the next person's profile and no tap gets deleted unsaved.
  const db = getDB()
  const ns = getNamespaceId()
  await removeLeftoverMailboxes(phone)

  const { on, status } = await homeButtonsNow()
  const row = on ? await readMailboxRow(db) : null
  if (!row || !status) return result
  result.on = true

  if (status.waiting) {
    // The old total has to be carried into the database before any new day is added next to it.
    await migrateSurvivalFromLocalStorage(pin)
    if (!survivalMigrationDone(pin)) return result // the taps just keep waiting
    const key = await loadPrivateKey(row.privateKey)
    for (let batch = await phone.take(row.box); batch.length; batch = await phone.take(row.box)) {
      const done: string[] = []
      const unreadable: string[] = []
      try {
        const taps: Array<{ name: string; tap: Tap }> = []
        for (const { name, envelope } of batch) {
          const tap = await openTap(envelope, row.box, key)
          if (tap) taps.push({ name, tap }); else unreadable.push(name)
        }
        taps.sort((a, b) => a.tap.at - b.tap.at) // in the order they were tapped
        for (const { name, tap } of taps) {
          if (getNamespaceId() !== ns) throw new Error('Somebody else unlocked. Stopping.')
          if ((await fileTap(db, tap)) === 'filed') result.filed++
          done.push(name)
        }
      } finally {
        // Even if one fails, the ones that ARE saved get cleared away.
        if (done.length || unreadable.length) await phone.settle(row.box, done, unreadable)
        result.unreadable += unreadable.length
      }
    }
  }

  const state = await loadSurvivalState(pin)
  const day = todayKey()
  const today = status.show && status.numbers ? await numbersFor(db, day) : null
  if (getNamespaceId() !== ns) return result
  if (result.filed) mirrorSurvival(pin, state)
  if (status.show) await phone.show(row.box, {
    count: state.count, day: state.checkedToday ? day : state.lastCheckedDate, // today's tick, even if a wrong clock once left a later day
    numbers: today && { day, body: today.physical, mind: today.mental },
  })
  return result
}

/**
 * Somebody chose to log out, so a day count on the home screen goes away too, until the next unlock.
 * Needs no key (by now there isn't one). It erases the readable copy itself, not just the drawing.
 *
 * NOT for the automatic lock in the background: that one fires every time you leave the app, so the
 * count would never be there to see.
 */
export async function hideShownCount(): Promise<void> {
  const phone = homeButtons()
  if (!phone) return
  const busy = running
  try { await phone.hide() } catch { await phone.hide() } // one more try: this one matters
  if (!busy) return
  // A catch-up was halfway through and may have been about to put the count back. Erase it once more.
  await busy.catch(() => {})
  await phone.hide()
}

/** The theme changed. Touches nothing but the colours. */
export async function recolourHomeButtons(colours: Record<string, number>): Promise<void> {
  const row = await readMailboxRow(getDB())
  if (row) await homeButtons()?.recolour(row.box, colours)
}

/** Change the look or the showing switch. */
export async function changeHomeButtons(pin: string | null, settings: ButtonSettings): Promise<void> {
  const phone = homeButtons()
  const row = await readMailboxRow(getDB())
  if (!phone || !row) throw new Error('The home screen buttons are off.')
  await phone.configure(row.box, settings)
  await syncHomeButtons(pin)
}

/** Ask the home screen to add a set. '' = it's asking now; 'unsupported' = do it by hand. */
export async function placeHomeButtons(size: ButtonSize): Promise<string> {
  const phone = homeButtons()
  const row = await readMailboxRow(getDB())
  if (!phone || !row) throw new Error('The home screen buttons are off.')
  for (let tries = 0; ; tries++) {
    const { problem } = await phone.place(row.box, size)
    if (problem !== 'not-yet') return problem
    if (tries >= 20) return 'unsupported'
    await new Promise(r => setTimeout(r, 250)) // Android is still learning that they exist
  }
}

export async function clearUnreadableTaps(): Promise<void> {
  const row = await readMailboxRow(getDB())
  if (row) await homeButtons()?.clearUnreadable(row.box)
}
