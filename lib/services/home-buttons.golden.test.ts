/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * home-buttons.golden.test.ts: a tap on the home screen ends up in the right person's records, on the
 * right day, exactly once. And when the buttons are off, they leave no trace at all.
 *
 * 🔒 Every PIN, tap and number in here is made up.
 *
 * 🧪 What's real and what's pretend: the filing, the mailbox, the deleting, the export and the key pair
 * are the app's own code. The phone is pretend (a few lists in memory), and its taps are sealed here the
 * way TapSealer.kt does it. Section 9 opens taps sealed by the REAL Kotlin code. As in pin-leak.golden,
 * the at-rest encryption answers immediately, because the pretend database can't wait for the real one.
 *
 * Run: npm test
 */
import 'fake-indexeddb/auto' // must load before Dexie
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
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

// The stand-in only answers for the profile's own key. Mailbox keys go to the real WebCrypto.
const subtle: any = (globalThis as any).crypto.subtle
const real = { importKey: subtle.importKey.bind(subtle), encrypt: subtle.encrypt.bind(subtle), decrypt: subtle.decrypt.bind(subtle) }
{
  const tight = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  subtle.importKey = async (format: any, data: any, alg: any, ...rest: any[]) =>
    alg === 'PBKDF2' ? { pin: Buffer.from(data) } : real.importKey(format, data, alg, ...rest)
  subtle.deriveKey = async (params: any, m: any) => ({ aesKey: nodeCrypto.pbkdf2Sync(m.pin, Buffer.from(params.salt), 1000, 32, 'sha256') })
  subtle.encrypt = (params: any, key: any, data: any) => {
    if (!key.aesKey) return real.encrypt(params, key, data)
    const c = nodeCrypto.createCipheriv('aes-256-gcm', key.aesKey, Buffer.from(params.iv))
    return Promise.resolve(tight(Buffer.concat([c.update(Buffer.from(data)), c.final(), c.getAuthTag()])))
  }
  subtle.decrypt = (params: any, key: any, data: any) => {
    if (!key.aesKey) return real.decrypt(params, key, data)
    try {
      const b = Buffer.from(data)
      const d = nodeCrypto.createDecipheriv('aes-256-gcm', key.aesKey, Buffer.from(params.iv))
      d.setAuthTag(b.subarray(b.length - 16))
      return Promise.resolve(tight(Buffer.concat([d.update(b.subarray(0, b.length - 16)), d.final()])))
    } catch (e) { return Promise.reject(e) }
  }
}

import { deriveSession, clearSessionKey, clearNamespacePointer, getNamespaceId, namespaceForPin } from '../database/session-crypto'
import { closeDB, deleteProfile, getDB, initializeDatabase } from '../database/dexie-db'
import { exportAllData, importData } from '../database/migration-helper'
import { loadSurvivalState, recordSurvival, todayKey, undoSurvival } from '../survival-check'
import { loadTouchBase, saveTouchBase } from '../touch-base'
import { usePretendPhone, type ButtonSettings, type HomeButtonsBridge, type OwnButton, type ShownCopy } from '../widget/bridge'
import {
  answerNumbersQuestion, changeHomeButtons, fileTap, hideShownCount, homeButtonsNow, openNumbersQuestions, recolourHomeButtons, settingsOf, homeButtonsPossible, syncHomeButtons, turnOffHomeButtons, turnOnHomeButtons,
} from '../widget/home-buttons'
import { BUTTON_SOLID, GLASS_STEPS, glassStep, glassTint, PANEL_SOLID, type GlassPart } from '../widget/glass'
import { readMailboxRow, readPlaces } from '../widget/mailbox-row'
import { HIDDEN_LIST_NAMES, OWN_PICTURES, ownButtonsNow, placesToChoose, removeOwnButton, setOwnButton, whereDoesItGo } from '../widget/own-buttons'
import { hasUnsavedWords, watchForUnsavedWords } from '../unsaved-words'
import { hideCustomTracker, unhideCustomTracker } from '../custom-trackers-hidden'
import { createRoutine, deleteRoutine } from '../routines/routines-config'
import { TRACKABLE_TRACKERS } from '../routines/trackable-registry'
import { VISIBILITY_SECTIONS } from '../visibility-sections'
import { setPref } from '../prefs'
import { ENVELOPE_BYTES, loadPrivateKey, newMailboxId, newMailboxKeys, openTap } from '../widget/tap-envelope'
import { contrast, LAVENDER_SKY, readableOr, TAUPE } from '../widget/button-colours'

let passed = 0, failed = 0
const say = console.log.bind(console)
const logged: string[] = []
for (const level of ['log', 'warn', 'error', 'info'] as const) (console as any)[level] = (...a: unknown[]) => { logged.push(a.map(String).join(' ')) }
function check(name: string, got: unknown, want: unknown = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (ok) passed++; else failed++
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
}

// ── the pretend phone ─────────────────────────────────────────────────────────
interface Box { key: string; settings: ButtonSettings; taps: Map<string, string>; bad: Map<string, string>; shown: null | ShownCopy; slots: OwnButton[] }
class PretendPhone implements HomeButtonsBridge {
  boxes = new Map<string, Box>()
  calls: string[] = []
  broken = new Set<string>()
  private go(what: string) { this.calls.push(what); if (this.broken.has(what)) throw new Error(`pretend trouble: ${what}`) }
  async session() { this.go('session'); return { wanted: '' } }
  async status(box: string) {
    this.go('status')
    const b = this.boxes.get(box)
    return b ? { exists: true, show: b.settings.show, numbers: b.settings.numbers, look: b.settings.look, clear: b.settings.clear, style: b.settings.style, slots: [...b.slots], placed: 1, waiting: b.taps.size, unreadable: b.bad.size } : { exists: false }
  }
  async setup(box: string, key: string, settings: ButtonSettings) { this.go('setup'); this.boxes.set(box, { key, settings, taps: new Map(), bad: new Map(), shown: null, slots: [] }) }
  async configure(box: string, settings: ButtonSettings) { this.go('configure'); const b = this.boxes.get(box)!; b.settings = settings; if (!settings.show) b.shown = null }
  heard: string[] = []
  async own(box: string, slots: OwnButton[]) { this.go('own'); this.heard.push(JSON.stringify(slots)); this.boxes.get(box)!.slots = slots.map(s => ({ ...s })) }
  async recolour(box: string, colours: Record<string, number>) { this.go('recolour'); const b = this.boxes.get(box)!; b.settings = { ...b.settings, colours } }
  async show(box: string, copy: ShownCopy) { this.go('show'); const b = this.boxes.get(box)!; if (b.settings.show) b.shown = { ...copy, numbers: b.settings.numbers ? copy.numbers : null } }
  async hide() { this.go('hide'); for (const b of this.boxes.values()) b.shown = null }
  async take(box: string) { this.go('take'); return [...this.boxes.get(box)!.taps].slice(0, 50).map(([name, envelope]) => ({ name, envelope })) }
  async settle(box: string, filed: string[], unreadable: string[]) {
    this.go('settle')
    const b = this.boxes.get(box)!
    filed.forEach(n => b.taps.delete(n))
    unreadable.forEach(n => { b.bad.set(n, b.taps.get(n)!); b.taps.delete(n) })
  }
  async clearUnreadable(box: string) { this.boxes.get(box)!.bad.clear() }
  async remove(box: string) { this.go('remove'); this.boxes.delete(box) }
  async place() { return { problem: '' } }
  only(): [string, Box] { return [...this.boxes][0] }
}

/** Seal a letter the way TapSealer.kt does. */
async function seal(publicKey: string, box: string, letter: object): Promise<string> {
  const key = await real.importKey('spki', Buffer.from(publicKey, 'base64'), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
  const tapKey = nodeCrypto.randomBytes(32), iv = nodeCrypto.randomBytes(12)
  const aes = await real.importKey('raw', tapKey, 'AES-GCM', false, ['encrypt'])
  const sealed = await real.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(`home-buttons-tap-v1:${box}`) }, aes, Buffer.from(JSON.stringify(letter).padEnd(256)))
  const locked = await real.encrypt({ name: 'RSA-OAEP' }, key, tapKey)
  return Buffer.concat([Buffer.from([1]), Buffer.from(locked), iv, Buffer.from(sealed)]).toString('base64')
}
const hex = (n: number) => nodeCrypto.randomBytes(n).toString('hex')
const checkOn = (day: string, at = `${day}T18:00:00Z`) => ({ v: 1, kind: 'check', id: hex(16), day, at: Date.parse(at) })
const numbersOn = (day: string, body: number, mind: number, at = `${day}T18:01:00Z`, saw?: [number, number]) =>
  ({ v: 1, kind: 'numbers', id: hex(16), day, at: Date.parse(at), body, mind, ...(saw ? { sawBody: saw[0], sawMind: saw[1] } : {}) })
/** the day's two numbers, and whether anything is being asked */
const pair = async (day: string) => { const e = await loadTouchBase(day); return e && [e.physical, e.mental] }
const asked = async () => (await openNumbersQuestions()).map(q => [q.day, q.home.physical, q.home.mental, q.app.physical, q.app.mental])

let phone = new PretendPhone()
async function tap(letter: object, which = phone.only()) {
  const envelope = await seal(which[1].key, which[0], letter)
  which[1].taps.set(`${hex(16)}.tap`, envelope)
  return envelope
}
const SETTINGS: ButtonSettings = { look: 'plain', show: false, numbers: false, clear: 0, style: 'theme', colours: {} }
const PIN = 'zq-alex-1', OTHER = 'zq-sam-2'
async function unlock(pin: string) { await deriveSession(pin); await initializeDatabase() }
function lock() { closeDB(); clearSessionKey(); clearNamespacePointer() }
async function fresh() {
  lock()
  for (const d of await indexedDB.databases()) await new Promise(r => { const q = indexedDB.deleteDatabase(d.name!); q.onsuccess = q.onerror = q.onblocked = r })
  store.clear()
  phone = new PretendPhone()
  usePretendPhone(phone)
  await unlock(PIN)
}
const checks = async () => (await getDB().daily_data.where('category').equals('survival').toArray()).filter(r => r.subcategory === 'check').map(r => r.date).sort()
const threw = async (work: () => Promise<unknown>) => { try { await work(); return false } catch { return true } }

async function main() {
  say('\n1. Off means off')
  await fresh()
  await recordSurvival(PIN)
  const rowsBefore = await getDB().daily_data.count(), keysBefore = [...store.keys()].sort()
  check('asking about the buttons says off', await homeButtonsNow(), { on: false, status: null })
  check('a catch-up does nothing', await syncHomeButtons(PIN), { on: false, filed: 0, unreadable: 0 })
  check('the phone was never asked for anything', phone.calls, [])
  check('no new records', await getDB().daily_data.count(), rowsBefore)
  check('no new storage keys', [...store.keys()].sort(), keysBefore)
  check('the database is still version 2', (await indexedDB.databases()).filter(d => d.name!.startsWith('ChaosCommand_')).map(d => d.version), [20])
  usePretendPhone(null)
  check('not the Android app: not possible at all', homeButtonsPossible(), false)
  check('...and deleting a profile never mentions buttons', 'buttonsLeft' in (await deleteProfile(await namespaceForPin(PIN), 10)), false)

  say('\n2. Turned on: what the phone is given')
  await fresh()
  await turnOnHomeButtons(SETTINGS)
  const ns = await namespaceForPin(PIN)
  const [box, kept] = phone.only()
  check('it is on', (await homeButtonsNow()).on)
  check("the mailbox id isn't the profile's id, or shaped like one", [box === ns, /^[0-9a-f]{24}$/.test(box)], [false, true])
  const given = JSON.stringify([...phone.boxes].map(([b, v]) => [b, v.key, v.settings]))
  const row = (await readMailboxRow(getDB()))!
  check('the phone holds no PIN, no profile id, no opening key', [PIN, ns, row.privateKey].map(s => given.includes(s)), [false, false, false])
  const pieces = Array.from({ length: ns.length - 7 }, (_, i) => ns.slice(i, i + 8))
  check('...not even a piece of the profile id', pieces.filter(p => given.includes(p)), [])
  check('the phone key really is a public key', nodeCrypto.createPublicKey({ key: Buffer.from(kept.key, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyDetails?.modulusLength, 3072)
  check('turning it on twice keeps the same mailbox', (await turnOnHomeButtons(SETTINGS), [...phone.boxes.keys()]), [box])
  const raw = await new Promise<any[]>(r => { const q = indexedDB.open(`ChaosCommand_${ns}`); q.onsuccess = () => { const g = q.result.transaction('daily_data').objectStore('daily_data').getAll(); g.onsuccess = () => { q.result.close(); r(g.result) } } })
  check('the opening key is encrypted where it lies', raw.filter(r => r.subcategory === 'home-buttons').map(r => String(r.content).startsWith('enc:v1:')), [true])
  const file = await exportAllData(PIN)
  check("a backup or a sync doesn't carry it", [file.includes(row.privateKey), file.includes('home-buttons'), file.includes(box)], [false, false, false])
  await importData(JSON.stringify({ version: '1.1', daily_data: [{ date: '2000-01-01', category: 'user', subcategory: 'home-buttons', content: { box: 'x', privateKey: 'x', filed: [] }, tags: [], metadata: { created_at: '2099-01-01T00:00:00Z', updated_at: '2099-01-01T00:00:00Z' } }] }))
  check("a file can't swap in another key", (await readMailboxRow(getDB()))!.privateKey === row.privateKey)

  say('\n3. Tapped while locked, filed at the next unlock')
  const start = await loadSurvivalState(PIN)
  lock()
  await tap(checkOn('2026-03-01'))
  await tap(checkOn('2026-03-01')) // pressed twice
  await tap(checkOn('2026-03-03')) // and another day, before the app was ever opened
  check('locked: nothing is filed', await syncHomeButtons(null), { on: false, filed: 0, unreadable: 0 })
  check('locked: the taps are all still waiting', kept.taps.size, 3)
  await unlock(PIN)
  check('unlocked: three taps filed', await syncHomeButtons(PIN), { on: true, filed: 3, unreadable: 0 })
  check('under the days they were tapped, one each', await checks(), ['2026-03-01', '2026-03-03'])
  check('two more days survived, not three', (await loadSurvivalState(PIN)).count - start.count, 2)
  check('and the sealed copies are gone', kept.taps.size, 0)
  check('the old localStorage copy agrees', store.get(`survivalCount_${ns}`), String(start.count + 2))

  say('\n4. The same tap again changes nothing')
  const again = checkOn('2026-03-04')
  await tap(again); await tap(again)
  await syncHomeButtons(PIN)
  const total = (await loadSurvivalState(PIN)).count
  const mine = (await getDB().daily_data.toArray()).find(r => r.date === '2026-03-04')!
  await getDB().daily_data.delete(mine.id!) // the person un-checked it in the app
  await tap(again)
  check('it is thrown away without being filed', (await syncHomeButtons(PIN)).filed, 0)
  check("a day somebody un-checked doesn't come back", (await loadSurvivalState(PIN)).count, total - 1)
  check('...and nothing is left waiting', kept.taps.size, 0)
  const both = checkOn('2026-03-05')
  await Promise.all([fileTap(getDB(), { ...both, kind: 'check' }), fileTap(getDB(), { ...both, kind: 'check' })])
  check('the same tap twice at the same moment: one record', (await checks()).filter(d => d === '2026-03-05').length, 1)

  say('\n5. Already checked in the app')
  await recordSurvival(PIN)
  const today = todayKey(), had = await loadSurvivalState(PIN)
  await tap({ ...checkOn('2026-03-01'), id: hex(16), day: today, at: Date.now() })
  await syncHomeButtons(PIN)
  check('stays checked and is counted once', await loadSurvivalState(PIN), had)
  await undoSurvival(PIN)
  const [envelopeForToday] = [{ ...checkOn(today), at: Date.now() }]
  await tap(envelopeForToday)
  await Promise.all([recordSurvival(PIN), syncHomeButtons(PIN)])
  check('tapped in both places at once: one record', (await checks()).filter(d => d === today).length, 1)

  say('\n6. The old total from before (the count is sacred)')
  await fresh()
  const ns6 = await namespaceForPin(PIN)
  store.set(`survivalCount_${ns6}`, '104'); store.set(`lastCheckedDate_${ns6}`, '2026-02-10'); store.set(`survivalChecked_${ns6}`, 'true')
  await turnOnHomeButtons(SETTINGS)
  await tap(checkOn('2026-02-10')) // already inside the 104
  await tap(checkOn('2026-02-11'))
  await syncHomeButtons(PIN)
  check('104 and one new day is 105', (await loadSurvivalState(PIN)).count, 105)
  await fresh()
  store.set(`survivalCount_${ns6}`, '104'); store.set(`lastCheckedDate_${ns6}`, '2026-02-10')
  await turnOnHomeButtons(SETTINGS)
  await tap(checkOn('2026-02-11'))
  const table = Object.getPrototypeOf(getDB().daily_data), realAdd = table.add
  table.add = function (r: any, ...rest: any[]) { return r?.subcategory === 'legacy-count' ? Promise.reject(new Error('pretend disk trouble')) : realAdd.call(this, r, ...rest) }
  await syncHomeButtons(PIN)
  table.add = realAdd
  check("if the old total can't be carried over yet, the tap waits", [phone.only()[1].taps.size, (await checks()).length], [1, 0])
  await syncHomeButtons(PIN)
  check('next time both are right', (await loadSurvivalState(PIN)).count, 105)

  say('\n7. The two numbers')
  await fresh()
  await turnOnHomeButtons(SETTINGS)
  await tap(numbersOn('2026-03-01', -3, 10))
  await syncHomeButtons(PIN)
  let e = (await loadTouchBase('2026-03-01'))!
  check('saved for the day they were picked', [e.physical, e.mental, e.confounders], [-3, 10, []])
  check("numbers alone don't check the day", await checks(), [])

  say('\n7b. Numbers in the app, then numbers on the buttons, the same day')
  const SOON = '2099-01-01T00:00:00Z', SOONER = '2098-01-01T00:00:00Z'
  await saveTouchBase('2026-03-02', { physical: -3, mental: 1, confounders: ['travel'], notes: 'made-up note' })
  await tap(numbersOn('2026-03-02', 0, 0, SOON)) // showing off: the buttons said nothing, so 0, 0 was where they started
  await syncHomeButtons(PIN)
  check("the app's numbers stay", await pair('2026-03-02'), [-3, 1])
  check('and it asks which should stay', await asked(), [['2026-03-02', 0, 0, -3, 1]])
  check('the tap itself is done with', phone.only()[1].taps.size, 0)
  lock(); await unlock(PIN); await syncHomeButtons(PIN)
  check("closed without an answer: it's still there at the next unlock", (await asked()).length, 1)
  const file7 = await exportAllData(PIN)
  check('a question never leaves the phone', [file7.includes('home-buttons'), file7.includes('made-up note')], [false, true])
  const [q7] = await openNumbersQuestions()
  check('"already in the app" keeps them', [await answerNumbersQuestion(q7, 'app'), await pair('2026-03-02'), await asked()], [true, [-3, 1], []])
  await tap(numbersOn('2026-03-02', 2, 0, SOON))
  await syncHomeButtons(PIN)
  const [q8] = await openNumbersQuestions()
  await saveTouchBase('2026-03-02', { physical: 4, mental: 4, confounders: ['travel'], notes: 'made-up note' })
  check('changed in the app while the question was up: nothing happens', [await answerNumbersQuestion(q8, 'home'), await pair('2026-03-02')], [false, [4, 4]])
  check('and it asks again with what is true now', await asked(), [['2026-03-02', 2, 0, 4, 4]])
  check('"from your home screen" takes those', [await answerNumbersQuestion((await openNumbersQuestions())[0], 'home'), await pair('2026-03-02'), await asked()], [true, [2, 0], []])
  e = (await loadTouchBase('2026-03-02'))!
  check('and the chips and the note are still there', [e.confounders, e.notes], [['travel'], 'made-up note'])

  say('\n7c. When there is nothing to ask')
  await saveTouchBase('2026-03-03', { physical: 1, mental: 2, confounders: [] })
  await tap(numbersOn('2026-03-03', 1, 2, SOON))
  await syncHomeButtons(PIN)
  check('the same pair: no question is even written down', (await getDB().daily_data.toArray()).filter(x => x.subcategory === 'home-buttons-questions').length, 0)
  check('the same pair: done, no question', [await pair('2026-03-03'), await asked()], [[1, 2], []])
  await tap(numbersOn('2026-03-03', 5, -5, SOON, [1, 2]))
  await syncHomeButtons(PIN)
  check('they were shown 1, 2 and changed it: replaced, no question', [await pair('2026-03-03'), await asked()], [[5, -5], []])
  await saveTouchBase('2026-03-04', { physical: 7, mental: 7, confounders: [] })
  await saveTouchBase('2026-03-07', { physical: -3, mental: 1, confounders: [] })
  await tap(numbersOn('2026-03-07', 2, 2, SOONER, [-3, 1]))
  await tap(numbersOn('2026-03-07', 3, 3, SOON, [2, 2]))
  await tap(numbersOn('2026-03-07', 4, 4, '2099-02-01T00:00:00Z', [3, 3]))
  await syncHomeButtons(PIN)
  check('changed three times in a row, each time seeing the last: the last one, no question', [await pair('2026-03-07'), await asked()], [[4, 4], []])
  await tap(numbersOn('2026-03-04', 5, -5, SOON, [1, 2]))
  await syncHomeButtons(PIN)
  check('they were shown something older than what is there: it asks', [await pair('2026-03-04'), await asked()], [[7, 7], [['2026-03-04', 5, -5, 7, 7]]])
  await saveTouchBase('2026-03-04', { physical: 5, mental: -5, confounders: [] })
  check('the two agree by now: the question puts itself away', await asked(), [])

  say('\n7d. Several picks for one day')
  await tap(numbersOn('2026-03-05', 1, 1, '2026-03-05T10:00:00Z'))
  await tap(numbersOn('2026-03-05', 3, 3, '2026-03-05T12:00:00Z'))
  await tap(numbersOn('2026-03-05', 2, 2, '2026-03-05T11:00:00Z'))
  await syncHomeButtons(PIN)
  check('nothing in the app: the newest counts, no question', [await pair('2026-03-05'), await asked()], [[3, 3], []])
  await tap(numbersOn('2026-03-05', 4, 4, '2026-03-05T13:00:00Z'))
  await syncHomeButtons(PIN)
  await tap(numbersOn('2026-03-05', 9, 9, '2026-03-05T09:00:00Z'))
  await syncHomeButtons(PIN)
  check('changing your own earlier pick is fine, an older one coming late is not', [await pair('2026-03-05'), await asked()], [[4, 4], []])
  await saveTouchBase('2026-03-06', { physical: -1, mental: -1, confounders: [] })
  await tap(numbersOn('2026-03-06', 1, 1, SOONER))
  await tap(numbersOn('2026-03-06', 2, 2, SOON))
  await syncHomeButtons(PIN)
  check('with numbers in the app: one question, about the newest', [await pair('2026-03-06'), await asked()], [[-1, -1], [['2026-03-06', 2, 2, -1, -1]]])
  await tap(numbersOn('2026-03-06', 1, 1, SOONER))
  await syncHomeButtons(PIN)
  check("an older pick doesn't take its place", await asked(), [['2026-03-06', 2, 2, -1, -1]])
  await saveTouchBase('2026-03-05', { physical: 0, mental: 0, confounders: [] })
  await tap(numbersOn('2026-03-05', 8, 8, '2026-03-05T14:00:00Z'))
  await syncHomeButtons(PIN)
  check("once it's been changed in the app it's the app's answer, and it asks again", [await pair('2026-03-05'), (await asked()).length], [[0, 0], 2])
  await turnOffHomeButtons(PIN)
  check('switching the buttons off does not lose an open question', (await asked()).length, 2)
  for (const q of await openNumbersQuestions()) await answerNumbersQuestion(q, 'app')
  check('all answered: no trace left', (await getDB().daily_data.toArray()).filter(x => String(x.subcategory).startsWith('home-buttons')).length, 0)
  await turnOnHomeButtons(SETTINGS)

  say('\n8. Days, midnight and travel')
  await tap(checkOn('2026-12-31', '2027-01-01T06:59:59Z')) // 11:59 pm in Denver
  await tap(checkOn('2027-01-01', '2027-01-01T07:00:00Z')) // midnight in Denver
  await tap(checkOn('2028-02-29'))
  const zone = process.env.TZ
  process.env.TZ = 'Pacific/Auckland' // unlocked after a long flight
  await syncHomeButtons(PIN)
  process.env.TZ = zone ?? ''; if (!zone) delete process.env.TZ
  check('each under the day it was where the person tapped', await checks(), ['2026-12-31', '2027-01-01', '2028-02-29'])

  say("\n9. Taps that can't be opened")
  const [b9, box9] = phone.only()
  const before9 = (await checks()).length
  const good = await tap(checkOn('2026-04-01'))
  box9.taps.clear()
  const flip = (i: number) => { const b = Buffer.from(good, 'base64'); b[i] ^= 1; return b.toString('base64') }
  const strangers = await newMailboxKeys()
  const damaged = [flip(0), flip(5), flip(390), flip(500), flip(ENVELOPE_BYTES - 1), good.slice(0, 200), '', '%%%',
    await seal(strangers.publicKey, b9, checkOn('2026-04-01')),        // sealed with somebody else's key
    await seal(box9.key, newMailboxId(), checkOn('2026-04-01')),       // meant for another mailbox
    await seal(box9.key, b9, { ...checkOn('2026-04-01'), day: '2026-02-30' }),
    await seal(box9.key, b9, { ...checkOn('2026-04-01'), day: '../../x' }),
    await seal(box9.key, b9, { ...checkOn('2026-04-01'), v: 2 }),
    await seal(box9.key, b9, numbersOn('2026-04-01', 11, 0)),
    await seal(box9.key, b9, { ...numbersOn('2026-04-01', 1, 0), mind: '9' })]
  damaged.forEach((d, i) => box9.taps.set(`${String(i).padStart(32, '0')}.tap`, d))
  await tap(checkOn('2026-04-02'))
  check('the good one is filed and the rest are counted as unreadable', await syncHomeButtons(PIN), { on: true, filed: 1, unreadable: damaged.length })
  check('none of them became a record', (await checks()).length, before9 + 1)
  check("they're set aside, not hidden and not retried", [box9.taps.size, box9.bad.size], [0, damaged.length])

  say('\n10. When saving fails, the tap is kept')
  await tap(checkOn('2026-05-01'))
  const t10 = Object.getPrototypeOf(getDB().daily_data), add10 = t10.add
  t10.add = () => Promise.reject(new Error('pretend disk trouble'))
  check('it says so', await threw(() => syncHomeButtons(PIN)))
  t10.add = add10
  check('the tap is still waiting', box9.taps.size, 1)
  check('and was not marked as filed', (await syncHomeButtons(PIN)).filed, 1)
  await tap(checkOn('2026-05-02'))
  phone.broken.add('settle')
  await threw(() => syncHomeButtons(PIN)) // saved, then the phone fails to delete its copy
  phone.broken.clear()
  const count10 = (await loadSurvivalState(PIN)).count
  check('saved but not deleted: next time it is recognised', [(await syncHomeButtons(PIN)).filed, (await loadSurvivalState(PIN)).count - count10, box9.taps.size], [0, 0, 0])

  say('\n11. Two people, one phone')
  lock(); await unlock(OTHER)
  check("the other person's buttons are off", (await homeButtonsNow()).on, false)
  await turnOnHomeButtons(SETTINGS)
  const theirBox = [...phone.boxes].find(([b]) => b !== b9)!
  await tap(checkOn('2026-06-01'), [b9, box9]) // the first person's button
  check("the other person's unlock doesn't touch it", [(await syncHomeButtons(OTHER)).filed, box9.taps.size, (await checks()).length], [0, 1, 0])
  await tap(checkOn('2026-06-02'), theirBox)
  const slow = phone.take.bind(phone)
  phone.take = async b => { const t = await slow(b); lock(); await unlock(PIN); return t } // somebody else unlocks halfway through
  check('switching people in the middle stops the filing', await threw(() => syncHomeButtons(OTHER)))
  phone.take = slow
  check('(and the first person really is the one unlocked now)', getNamespaceId(), ns)
  check("switching people in the middle files nothing in the wrong place", [(await checks()).includes('2026-06-02'), theirBox[1].taps.size], [false, 1])
  await syncHomeButtons(PIN)
  check('the first person gets their own', (await checks()).includes('2026-06-01'))

  say('\n12. Showing the count')
  check('off: the phone was never told a number', [box9.shown, phone.calls.includes('show')], [null, false])
  await changeHomeButtons(PIN, { ...SETTINGS, show: true })
  const now12 = await loadSurvivalState(PIN)
  check('on: it gets the real count', box9.shown, { count: now12.count, day: now12.checkedToday ? todayKey() : now12.lastCheckedDate, numbers: null })
  const day12 = todayKey()
  await saveTouchBase(day12, { physical: -3, mental: 1, confounders: [] })
  const told: ShownCopy[] = [], show12 = phone.show.bind(phone)
  phone.show = async (b, copy) => { told.push(copy); return show12(b, copy) }
  await syncHomeButtons(PIN)
  check("switched on before the wording named the numbers: the phone isn't even told them", told.map(t => t.numbers), [null])
  await changeHomeButtons(PIN, { ...SETTINGS, show: true, numbers: true })
  check('said yes to the new wording: today\'s numbers are there', box9.shown!.numbers, { day: day12, body: -3, mind: 1 })
  await tap({ ...numbersOn(day12, 2, 0, undefined, [-3, 1]), at: Date.now() + 1000 }, [b9, box9])
  await syncHomeButtons(PIN)
  check('changed out there after seeing them: replaced, and shown', [await pair(day12), box9.shown!.numbers, await asked()], [[2, 0], { day: day12, body: 2, mind: 0 }, []])
  // Held still at the last moment, when it has already read the old numbers:
  const told12 = phone.show
  let letGo = () => {}, reached = () => {}
  const atShow = new Promise<void>(go => { reached = go }), gate = new Promise<void>(go => { letGo = go })
  phone.show = async (b, copy) => { reached(); await gate; return told12(b, copy) }
  const first12 = syncHomeButtons(PIN)
  await atShow
  await saveTouchBase(day12, { physical: 6, mental: 6, confounders: [] }) // something new is saved in the app
  const second12 = syncHomeButtons(PIN)
  letGo()
  await Promise.all([first12, second12])
  phone.show = told12
  check('a change in the app is on the phone right after', box9.shown!.numbers, { day: day12, body: 6, mind: 6 })
  await undoSurvival(PIN)
  await syncHomeButtons(PIN)
  const un12 = box9.shown!.day
  await recordSurvival(PIN)
  await syncHomeButtons(PIN)
  check('so is a check-in made in the app', [un12 === day12, box9.shown!.day], [false, day12])
  await getDB().daily_data.where('[date+category+subcategory]').equals([day12, 'touch-base', 'daily']).delete()
  await syncHomeButtons(PIN)
  check('numbers taken out again in the app are gone from the phone', box9.shown!.numbers, null)
  phone.show = show12
  await changeHomeButtons(PIN, { ...SETTINGS, show: false })
  check('off again: erased', box9.shown, null)
  await recolourHomeButtons({ back: 1 })
  check('a theme refresh changes the colours and nothing else', box9.settings, { ...SETTINGS, colours: { back: 1 } })

  say('\n12b. Logging out hides the count')
  await changeHomeButtons(PIN, { ...SETTINGS, show: true })
  await tap(checkOn('2026-06-20'), [b9, box9])
  const waitingThen = box9.taps.size
  lock()
  await hideShownCount() // what user-context does right after locking
  check('the readable copy is erased, with no key around', box9.shown, null)
  check('the choice to show it, and the waiting taps, are kept', [box9.settings.show, box9.taps.size], [true, waitingThen])
  check('a catch-up while locked does not bring it back', [(await syncHomeButtons(PIN)).on, box9.shown], [false, null])
  await unlock(PIN)
  await syncHomeButtons(PIN)
  const back = await loadSurvivalState(PIN)
  check('the next unlock brings it back, up to date', box9.shown, { count: back.count, day: back.checkedToday ? todayKey() : back.lastCheckedDate, numbers: null })
  const realShow = phone.show.bind(phone)
  let goingOut: Promise<void> | null = null
  phone.show = async (b, c) => { lock(); goingOut ??= hideShownCount(); await new Promise(r => setTimeout(r, 20)); return realShow(b, c) } // logged out at the worst moment
  await syncHomeButtons(PIN)
  await goingOut
  phone.show = realShow
  check('logging out halfway through a catch-up still ends up hidden', box9.shown, null)
  box9.shown = { count: 1, day: '2026-06-20', numbers: null }
  const realHide = phone.hide.bind(phone)
  let failedOnce = false
  phone.hide = async () => { if (!failedOnce) { failedOnce = true; throw new Error('pretend trouble') } return realHide() }
  await hideShownCount()
  phone.hide = realHide
  check('if erasing fails the first time, it tries again', [failedOnce, box9.shown], [true, null])
  usePretendPhone(null)
  check('anywhere but the Android app: nothing happens', (await hideShownCount()) === undefined)
  usePretendPhone(phone)
  const context = readFileSync('lib/contexts/user-context.tsx', 'utf8')
  const bodyOf = (name: string) => context.match(new RegExp(`const ${name} = \\(\\) => \\{([\\s\\S]*?)\\n {2}\\}`))?.[1] ?? ''
  check('log out locks and hides', [/\block\(\)/.test(bodyOf('logout')), /hideShownCount\(\)/.test(bodyOf('logout'))], [true, true])
  check('switching person is a log out', /\blogout\(\)/.test(bodyOf('switchUser')))
  check('the background lock only locks', [/'hidden'\) lock\(\)/.test(context), /'hidden'\) logout\(\)/.test(context), bodyOf('lock').length > 50, bodyOf('lock').includes('hideShownCount')], [true, false, true, false])
  await unlock(PIN)
  await changeHomeButtons(PIN, SETTINGS)

  say('\n13. Deleting a profile')
  await tap(checkOn('2026-07-01'), [b9, box9])
  const clear = IDBObjectStore.prototype.clear
  IDBObjectStore.prototype.clear = function () { throw new Error('pretend disk trouble') }
  check('if the entries could not be erased, it fails', await threw(() => deleteProfile(ns, 10)))
  IDBObjectStore.prototype.clear = clear
  check('...and the waiting tap is still there', phone.boxes.get(b9)?.taps.size, 1)
  lock(); await unlock(PIN)
  check('a real delete takes the mailbox along', ['buttonsLeft' in (await deleteProfile(ns, 10)), phone.boxes.has(b9)], [false, false])
  check("the other person's mailbox stays", phone.boxes.has(theirBox[0]))
  lock(); await unlock(OTHER)
  check("...with their tap in it, which now gets filed", (await syncHomeButtons(OTHER)).filed, 1)
  phone.broken.add('remove')
  const stuck = await deleteProfile(await namespaceForPin(OTHER), 10)
  check("if the phone won't erase the buttons, it says so", stuck.buttonsLeft, true)
  phone.broken.clear()
  lock(); await unlock('zq-third-3')
  await syncHomeButtons('zq-third-3')
  check('and the next sign-in finishes the job', [phone.boxes.size, store.has('chaos-buttons-to-erase')], [0, false])

  say('\n14. Turning them off')
  await fresh()
  await turnOnHomeButtons(SETTINGS)
  await tap(checkOn('2026-08-01'))
  check('files what was waiting', [await turnOffHomeButtons(PIN), await checks()], [{ left: 0 }, ['2026-08-01']])
  check('then everything is gone, here and on the phone', [await readMailboxRow(getDB()), phone.boxes.size], [null, 0])
  await turnOnHomeButtons(SETTINGS)
  await tap(checkOn('2026-08-02'))
  phone.broken.add('take')
  check("a tap that can't be saved stops it, and it asks first", [await turnOffHomeButtons(PIN), phone.boxes.size], [{ left: 1 }, 1])
  check('"turn off anyway" works', [await turnOffHomeButtons(PIN, true), phone.boxes.size], [{ left: 0 }, 0])
  phone.broken.clear()
  phone.broken.add('setup')
  check("if the phone can't set up, it's off again with nothing left behind", [await threw(() => turnOnHomeButtons(SETTINGS)), await readMailboxRow(getDB())], [true, null])
  phone.broken.clear()
  await turnOnHomeButtons(SETTINGS)
  phone.boxes.clear() // records moved to a new phone, buttons stayed behind
  check('a new phone without the mailbox: off, and tidied up', [(await homeButtonsNow()).on, await readMailboxRow(getDB())], [false, null])

  say('\n14b. Your own buttons')
  await fresh()
  await turnOnHomeButtons(SETTINGS)
  const MINE = 'Purple teapot log', MINE_ID = 'zq-teapot-77', ROUTINE = 'Slow teapot morning'
  await getDB().daily_data.add({ date: '2026-01-01', category: 'user', subcategory: 'custom-trackers', content: { trackers: [{ id: MINE_ID, name: MINE }] }, tags: [], metadata: { created_at: 'x', updated_at: 'x' } } as any)
  const routine = createRoutine(PIN, { name: ROUTINE })!
  const offered = (await placesToChoose(PIN)).flatMap(g => g.places.map(p => p.name))
  check('it offers built-in trackers, their own, and routines', [offered.includes('Hydration'), offered.includes(MINE), offered.includes(ROUTINE)], [true, true, true])
  check('nothing set up: nothing out there, nothing kept', [await ownButtonsNow(PIN), await readPlaces(getDB())], [[], {}])
  await setOwnButton({ slot: 1, picture: 'star', word: '  Teal  ' }, { kind: 'tracker', id: 'hydration' })
  await setOwnButton({ slot: 2, picture: 'paw', word: '' }, { kind: 'tracker', id: MINE_ID })
  await setOwnButton({ slot: 3, picture: 'cup', word: 'a word that is far too long' }, { kind: 'routine', id: routine.id })
  const [, outThere] = phone.only()
  check('out there: a number, a picture, a word', outThere.slots, [{ slot: 1, picture: 'star', word: 'Teal' }, { slot: 2, picture: 'paw', word: '' }, { slot: 3, picture: 'cup', word: 'a word that is' }])
  const told14 = phone.heard.join() + JSON.stringify([...phone.boxes].map(([b, v]) => [b, v.settings, v.slots]))
  check('no name or id of a tracker or routine was ever said to the phone', ['hydration', 'Hydration', MINE, MINE_ID, ROUTINE, routine.id, 'tracker', 'routine', 'href'].filter(s => told14.includes(s)), [])
  check('each one opens the right page', [(await whereDoesItGo(PIN, 1) as any).href, (await whereDoesItGo(PIN, 2) as any).href, (await whereDoesItGo(PIN, 3) as any).href],
    ['/hydration', `/custom-tracker?id=${MINE_ID}`, `/routines/run?id=${routine.id}`])
  const file14 = await exportAllData(PIN)
  check('a backup or a sync does not carry it', [file14.includes('home-buttons'), file14.includes('"kind"')], [false, false])
  hideCustomTracker(MINE_ID, PIN)
  setPref('chaos-choice-hidden-trackers', JSON.stringify(['hydration']))
  deleteRoutine(PIN, routine.id)
  check('hidden or deleted: it needs a new choice, in Settings and when pressed', [(await ownButtonsNow(PIN)).map(b => b.opens.state), await whereDoesItGo(PIN, 1)], [['gone', 'gone', 'gone'], { state: 'gone' }])
  const offered2 = (await placesToChoose(PIN)).flatMap(g => g.places.map(p => p.name))
  check("and isn't offered", [offered2.includes('Hydration'), offered2.includes(MINE), offered2.includes(ROUTINE)], [false, false, false])
  unhideCustomTracker(MINE_ID, PIN)
  setPref('chaos-choice-hidden-trackers', '[]')
  check('shown again: works again', (await ownButtonsNow(PIN)).map(b => b.opens.state), ['ok', 'ok', 'gone'])
  const ids = new Set([...VISIBILITY_SECTIONS.flatMap(s => s.trackers.map(t => t.id)), 'medications', 'work-disability'])
  const NO_LIST = ['diabetes', 'thyroid', 'adrenal', 'journal', 'lines-tubes', 'command-zone'] // can't be hidden one by one
  check('every tracker is known to the "hide it" lists', TRACKABLE_TRACKERS.map(t => t.id).filter(id => !NO_LIST.includes(id) && !ids.has(HIDDEN_LIST_NAMES[id] ?? id)), [])
  await changeHomeButtons(PIN, { ...SETTINGS, clear: 50 })
  check('another setting leaves them alone', phone.only()[1].slots.length, 3)
  phone.broken.add('own')
  check("if the phone won't take it, the old choice stays", [await threw(() => setOwnButton({ slot: 1, picture: 'sun', word: '' }, { kind: 'tracker', id: 'sleep' })), (await readPlaces(getDB()))[1]], [true, { kind: 'tracker', id: 'hydration' }])
  phone.broken.clear()
  check('a picture that is not in the set is refused', await threw(() => setOwnButton({ slot: 1, picture: 'pill', word: '' }, { kind: 'tracker', id: 'sleep' })))
  await removeOwnButton(2)
  check('removed: gone from both sides', [phone.only()[1].slots.map(s => s.slot), Object.keys(await readPlaces(getDB()))], [[1, 3], ['1', '3']])
  lock(); await unlock(OTHER)
  check("somebody else unlocks: nothing, never the first person's place", [await whereDoesItGo(OTHER, 1), await ownButtonsNow(OTHER)], [{ state: 'none' }, []])
  await turnOnHomeButtons(SETTINGS)
  await setOwnButton({ slot: 1, picture: 'moon', word: '' }, { kind: 'tracker', id: 'sleep' })
  check('...or their own', (await whereDoesItGo(OTHER, 1) as any).href, '/sleep')
  lock(); await unlock(PIN)
  check("the first person's is still theirs", (await whereDoesItGo(PIN, 1) as any).href, '/hydration')
  await turnOffHomeButtons(PIN)
  check('switched off: every trace is gone', [(await getDB().daily_data.toArray()).filter(x => String(x.subcategory).startsWith('home-buttons')).length, await whereDoesItGo(PIN, 1)], [0, { state: 'none' }])
  const kotlinOwn = readFileSync('src-tauri/android-widget/java/com/chaoscascade/command/widget/OwnButtons.kt', 'utf8')
  check('the widget has the same pictures', [...kotlinOwn.matchAll(/"(\w+)" to R\.drawable\.hb_pic_(\w+)/g)].map(m => m[1] === m[2] && m[1]), [...OWN_PICTURES])

  say('\n14c. Half-typed words')
  const heard: Record<string, (e: any) => void> = {}
  const page = { addEventListener: (t: string, f: any) => { heard[t] = f }, removeEventListener: () => {} } as any
  const stop = watchForUnsavedWords(page)
  const note14: any = { tagName: 'TEXTAREA', value: '', isConnected: true }, pin14: any = { tagName: 'INPUT', type: 'password', value: '', isConnected: true }, slide14: any = { tagName: 'INPUT', type: 'range', value: '0', isConnected: true }
  for (const f of [note14, pin14]) heard.focusin({ target: f })
  check('looking at a field is not typing', hasUnsavedWords(), false)
  pin14.value = '1234'
  check('a PIN box never counts', hasUnsavedWords(), false)
  note14.value = 'made-up wor'
  check('half a word counts', hasUnsavedWords(), true)
  note14.value = ''
  check('cleared after saving: nothing to lose', hasUnsavedWords(), false)
  heard.pointerdown({ target: slide14 }); slide14.value = '4'
  check('a moved slider counts too', hasUnsavedWords(), true)
  slide14.isConnected = false
  check("a form that's gone doesn't", hasUnsavedWords(), false)
  const journal14: any = { tagName: 'DIV', innerHTML: '<p>before</p>', isConnected: true }
  journal14.closest = () => journal14
  heard.pointerdown({ target: { tagName: 'P', closest: () => journal14 } })
  check('opening a journal page is not writing', hasUnsavedWords(), false)
  journal14.innerHTML = '<p>before and a half-typed made-up sent</p>'
  check('a journal page (rich text, not a form field) counts', hasUnsavedWords(), true)
  journal14.innerHTML = '<p>before</p>'
  heard.pointerdown({ target: { tagName: 'BUTTON', closest: () => null } })
  check('pressing a button is not writing', hasUnsavedWords(), false)
  note14.value = 'x'; stop()
  check('after logging out, nothing is remembered', hasUnsavedWords(), false)

  say('\n15. The sample profile')
  lock(); await unlock('1111')
  const boxes15 = phone.boxes.size
  check('can never have them', [homeButtonsPossible(), await threw(() => turnOnHomeButtons(SETTINGS)), phone.boxes.size - boxes15], [false, true, 0])
  lock()

  say('\n16. Sealed by the real Kotlin code (src-tauri/android-widget)')
  const at = ['.', '..', '../..', '../../..'].map(up => join(up, 'lib/widget/kotlin-sealed.fixture.json')).find(existsSync)!
  const fx = JSON.parse(readFileSync(at, 'utf8'))
  const source = readFileSync(join('src-tauri/android-widget/java/com/chaoscascade/command/widget/TapSealer.kt'), 'utf8').replace(/\r\n/g, '\n')
  check('the sample was made by the TapSealer.kt that is here now (if not: node scripts/widget-crosscheck.mjs)', nodeCrypto.createHash('sha256').update(source).digest('hex'), fx.sealedBy)
  const kotlinKey = await loadPrivateKey(fx.madeUpOpeningKey)
  check('a check-in opens', await openTap(fx.check, fx.box, kotlinKey), { kind: 'check', id: 'a'.repeat(32), day: '2026-03-01', at: 1772400000000 })
  check('the numbers open', await openTap(fx.numbers, fx.box, kotlinKey), { kind: 'numbers', id: 'b'.repeat(32), day: '2026-03-01', at: 1772400001000, body: -10, mind: 7, saw: null })
  check('a changed answer opens, with what was shown', await openTap(fx.change, fx.box, kotlinKey), { kind: 'numbers', id: 'c'.repeat(32), day: '2026-03-01', at: 1772400002000, body: 10, mind: -10, saw: { body: -10, mind: 7 } })
  check('not for another mailbox', await openTap(fx.check, newMailboxId(), kotlinKey), null)

  say('\n17. Colours')
  check("Nova's sky is readable", readableOr(LAVENDER_SKY, {}), LAVENDER_SKY)
  check('black on white is 21 to 1', Math.round(contrast(0xff000000, 0xffffffff)), 21)
  check('pale on pale falls back', readableOr({ ...LAVENDER_SKY, ink: LAVENDER_SKY.back }), LAVENDER_SKY)
  check("a colour that couldn't be read falls back", readableOr({ ...LAVENDER_SKY, soft: NaN }), LAVENDER_SKY)

  say('\n17b. Taupe')
  const taupe = readFileSync('src-tauri/android-widget/java/com/chaoscascade/command/widget/Taupe.kt', 'utf8')
  const shades = Object.fromEntries([...taupe.matchAll(/val (\w+) = pick\(0x(\w{8}), 0x(\w{8})\)/g)].map(m => [m[1], [parseInt(m[2], 16), parseInt(m[3], 16)]]))
  const hexes = (i: number) => Object.fromEntries(Object.entries(shades).map(([k, v]) => [k, (v[i] & 0xffffff).toString(16).padStart(6, '0')]))
  // The theme rooms' own values. If a room changes, change these and Taupe.kt together.
  check('light is the room "taupe"', hexes(0), { back: 'e7e3d9', card: 'f2efe8', ink: '39342d', soft: 'dbd4c7', softInk: '39342d', strong: '5d564b', strongInk: 'ffffff', line: '937c53' })
  check('dark is the room "taupe-dark"', hexes(1), { back: '1e150e', card: '2a1e14', ink: 'ecdcc6', soft: '3a2c1f', softInk: 'ecdcc6', strong: 'e2c49c', strongInk: '1e150e', line: 'a48a6f' })
  for (const [i, name] of ['light', 'dark'].entries()) {
    const at = (a: string, b: string) => contrast(shades[a][i], shades[b][i])
    check(`${name}: every pair of words and background is 4.5 to 1 or better`, [at('ink', 'back'), at('ink', 'card'), at('softInk', 'soft'), at('strongInk', 'strong')].filter(c => !(c >= 4.5)), [])
    check(`${name}: the border stands out from the card`, at('line', 'back') >= 3)
  }
  const own = (i: number) => Object.fromEntries(Object.keys(TAUPE.light).map(k => [k, shades[k][i]]))
  check('the previews in Settings use the same Taupe', [TAUPE.light, TAUPE.dark], [own(0), own(1)])

  say('\n17c. Five steps from solid to clear')
  const over = (c: number, solid: number, wall: number) => [16, 8, 0].reduce((sum, s) =>
    (sum | (Math.round(((c >>> s) & 255) * solid / 255 + ((wall >>> s) & 255) * (1 - solid / 255)) << s)) >>> 0, 0xff000000)
  check('the names, and older settings land on the nearest one', [GLASS_STEPS.length, [0, 12, 13, 25, 50, 75, 90, 100].map(glassStep)], [5, [0, 0, 1, 1, 2, 3, 4, 4]])
  check('the panel goes away completely', PANEL_SOLID[4], 0)
  const PARTS: GlassPart[] = ['main', 'other', 'words']
  const themes: Record<string, number[]> = { 'light blue': [0xff1565c0, 0xffbbdefb], lavender: [0xffcbb4ff, 0xff33243f], black: [0xff000000, 0xff000000], white: [0xffffffff, 0xffffffff],
    yellow: [0xffffff00, 0xffffffaa], taupe: [TAUPE.light.strong, TAUPE.light.soft], 'taupe dark': [TAUPE.dark.strong, TAUPE.dark.soft] }
  for (const [name, colours] of Object.entries(themes)) {
    const worst: number[] = []
    let brighter = 0
    for (const colour of colours) for (const part of PARTS) {
      let before = part === 'words' ? 99 : 21 / contrast(0xffffffff, colour) // starting from Solid itself
      for (let step = 1; step < 5; step++) {
        const tint = glassTint(colour, step, part, name.startsWith('taupe'))
        for (const wall of [0xffffffff, 0xff000000, 0xffffee00]) worst.push(contrast(0xffffffff, over(tint, BUTTON_SOLID[step], wall)))
        const light = 21 / contrast(0xffffffff, tint)
        if (light > before + 1e-9) brighter++
        before = light
      }
    }
    check(`${name}: white words are 4.5 to 1 or better at every step, over white, black and yellow`, worst.filter(c => !(c >= 4.5)), [])
    check(`${name}: never brighter than the step before, Solid included`, brighter, 0)
  }
  check('a light theme really gets dark at the second step', contrast(0xffffffff, glassTint(0xffbbdefb, 1, 'other')) > 7)
  const glassSource = readFileSync('src-tauri/android-widget/java/com/chaoscascade/command/widget/Glass.kt', 'utf8').replace(/\r\n/g, '\n')
  check('the answers below come from the Glass.kt that is here now (if not: node scripts/widget-crosscheck.mjs)', nodeCrypto.createHash('sha256').update(glassSource).digest('hex'),
    JSON.parse(readFileSync('lib/widget/kotlin-sealed.fixture.json', 'utf8')).glassBy)
  const kotlinSays = (JSON.parse(readFileSync('lib/widget/kotlin-sealed.fixture.json', 'utf8')).glass as string[]).map(l => l.split(' '))
  check('the widget and the preview make the same colours', [kotlinSays.length, kotlinSays.filter(([c, part, step, out, dull]) => glassTint(parseInt(c, 16), +step, part as GlassPart, dull === 'true') !== parseInt(out, 16))], [600, []])
  const loud = (c: number) => { const v = [16, 8, 0].map(s => (c >>> s) & 255); return (Math.max(...v) - Math.min(...v)) / Math.max(...v) }
  check('Taupe stays dull', [TAUPE.light.strong, TAUPE.dark.strong].map(c => loud(glassTint(c, 1, 'main', true)) < 0.5), [true, true])

  check('nothing chosen yet means: plain, hidden, solid, own theme', settingsOf(null, {}), SETTINGS)
  check('a choice is kept', settingsOf({ exists: true, style: 'taupe-auto', look: 'unicorn', show: true, clear: 50 }, {}), { look: 'unicorn', show: true, numbers: false, clear: 50, style: 'taupe-auto', colours: {} })
  check('numbers only ever show when showing is on', [settingsOf({ exists: true, show: false, numbers: true }, {}).numbers, settingsOf({ exists: true, show: true, numbers: true }, {}).numbers], [false, true])
  check('a style nobody knows means: own theme', settingsOf({ exists: true, style: 'sparkles' }, {}).style, 'theme')

  say('\n18. Nothing personal in the log')
  check('no PIN, no profile id, no mailbox id', [PIN, OTHER, ns, b9, box].filter(s => logged.some(l => l.includes(s))), [])

  say(`\n${failed ? '❌' : '✅'} home-buttons: ${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
main().catch(e => { say('❌ home-buttons stopped early:', e); process.exit(1) })
