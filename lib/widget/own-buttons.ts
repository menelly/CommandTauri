/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✋ own-buttons.ts: up to three buttons somebody sets up themselves. One tap, and the app opens on that
 * tracker or routine (after the PIN).
 *
 * ── THE HOME SCREEN DOESN'T KNOW WHERE THEY GO ──────────────────────────────
 * Out there it's a number, a picture from a plain set, and a word the person typed, if any. What the number
 * opens is a row in the encrypted database that skips exports, sync and AI access. So the phone's files can't
 * tell anybody which tracker somebody uses most. The real name is never filled in, not even as an idea.
 *
 * Relative imports only, so the plain-node golden tests can load it.
 */
import { getDB, type ChaosCommandCenterDB } from '../database/dexie-db'
import { getPref } from '../prefs'
import { getHiddenCustomTrackers } from '../custom-trackers-hidden'
import { VISIBILITY_SECTIONS } from '../visibility-sections'
import { listRoutines } from '../routines/routines-config'
import { loadCustomTrackables } from '../routines/load-trackables'
import { TRACKABLE_CATEGORY_LABELS, TRACKABLE_CATEGORY_ORDER, TRACKABLE_TRACKERS, getTrackable } from '../routines/trackable-registry'
import { homeButtons, type OwnButton } from './bridge'
import { readMailboxRow, readPlaces, savePlaces, type Place } from './mailbox-row'

/** The plain set, the same names as OwnButtons.kt. Nothing in it is about health. */
export const OWN_PICTURES = ['star', 'moon', 'sun', 'cloud', 'leaf', 'flower', 'cup', 'book', 'bell', 'flag', 'music', 'paw'] as const
export const LONGEST_WORD = 14
export type Slot = OwnButton['slot']
export const SLOTS: Slot[] = [1, 2, 3]

/** A few trackers go by another name on the "which trackers do I see" lists. */
export const HIDDEN_LIST_NAMES: Record<string, string> = {
  pain: 'pain-tracking', bathroom: 'digestive-health', weather: 'weather-environment', seizure: 'seizure-tracking',
  'mental-health': 'mental-health-general', anxiety: 'anxiety-tracker', 'self-care': 'self-care-tracker',
  sensory: 'sensory-tracker', 'missed-work': 'work-disability',
}

function hiddenBuiltIns(): Set<string> {
  const hidden = new Set<string>()
  for (const section of VISIBILITY_SECTIONS) {
    try { for (const id of JSON.parse(getPref(section.storageKey) || '[]')) hidden.add(String(id)) } catch { /* none, then */ }
  }
  return hidden
}
const isHidden = (id: string, hidden: Set<string>) => hidden.has(HIDDEN_LIST_NAMES[id] ?? id)

const customOnes = (db: ChaosCommandCenterDB) =>
  loadCustomTrackables(category => db.daily_data.where('category').equals(category).toArray())

export interface PlaceGroup { label: string; places: Array<{ place: Place; name: string }> }

/** Everything a button can open, for the list in Settings. Hidden trackers aren't offered. */
export async function placesToChoose(pin: string): Promise<PlaceGroup[]> {
  const db = getDB()
  const hidden = hiddenBuiltIns(), hiddenCustom = getHiddenCustomTrackers(pin)
  const groups: PlaceGroup[] = []
  const routines = listRoutines(pin)
  if (routines.length) groups.push({ label: 'Routines', places: routines.map(r => ({ place: { kind: 'routine', id: r.id }, name: r.name })) })
  const trackers = [...TRACKABLE_TRACKERS.filter(t => !isHidden(t.id, hidden)), ...(await customOnes(db)).filter(t => !hiddenCustom.has(t.id))]
  for (const category of TRACKABLE_CATEGORY_ORDER) {
    const places = trackers.filter(t => t.category === category).map(t => ({ place: { kind: 'tracker' as const, id: t.id }, name: t.label }))
    if (places.length) groups.push({ label: TRACKABLE_CATEGORY_LABELS[category], places })
  }
  return groups
}

export type Found = { state: 'none' } | { state: 'gone' } | { state: 'ok'; href: string; name: string }

async function find(db: ChaosCommandCenterDB, pin: string, place: Place | undefined): Promise<Found> {
  if (!place) return { state: 'none' }
  if (place.kind === 'routine') {
    const r = listRoutines(pin).find(x => x.id === place.id)
    return r ? { state: 'ok', href: `/routines/run?id=${encodeURIComponent(r.id)}`, name: r.name } : { state: 'gone' }
  }
  const builtIn = getTrackable(place.id)
  if (builtIn) return isHidden(builtIn.id, hiddenBuiltIns()) ? { state: 'gone' } : { state: 'ok', href: builtIn.href, name: builtIn.label }
  const custom = (await customOnes(db)).find(t => t.id === place.id)
  return custom && !getHiddenCustomTrackers(pin).has(custom.id) ? { state: 'ok', href: custom.href, name: custom.label } : { state: 'gone' }
}

/**
 * "Number 2 was pressed." Looked up for whoever is unlocked NOW: their own number 2, or nothing. If somebody
 * else set up that button, this person never lands in the first one's place.
 */
export async function whereDoesItGo(pin: string, slot: number): Promise<Found> {
  const db = getDB()
  return find(db, pin, (await readPlaces(db))[slot as Slot])
}

export interface OwnButtonNow extends OwnButton { opens: Found; place: Place | null }

/** The buttons as they are now, for Settings. `opens.state` of 'gone' means: needs a new choice. */
export async function ownButtonsNow(pin: string): Promise<OwnButtonNow[]> {
  const phone = homeButtons()
  const db = getDB()
  const row = await readMailboxRow(db)
  if (!phone || !row) return []
  const places = await readPlaces(db)
  const { slots = [] } = await phone.status(row.box)
  return Promise.all(slots.map(async s => ({ ...s, place: places[s.slot] ?? null, opens: places[s.slot] ? await find(db, pin, places[s.slot]) : { state: 'gone' as const } })))
}

/** Set one up, or change it. The place is saved first: a button that does nothing is better than a lost choice. */
export async function setOwnButton(button: OwnButton, place: Place): Promise<void> {
  const phone = homeButtons()
  const db = getDB()
  const row = await readMailboxRow(db)
  if (!phone || !row) throw new Error('The home screen buttons are off.')
  if (!(OWN_PICTURES as readonly string[]).includes(button.picture)) throw new Error('Pick a picture first.')
  const before = await readPlaces(db)
  await savePlaces(db, { ...before, [button.slot]: { kind: place.kind, id: place.id } })
  try {
    const { slots = [] } = await phone.status(row.box)
    const word = button.word.trim().slice(0, LONGEST_WORD)
    await phone.own(row.box, [...slots.filter(s => s.slot !== button.slot), { slot: button.slot, picture: button.picture, word }])
  } catch (e) {
    await savePlaces(db, before)
    throw e
  }
}

/** Off the home screen first, then out of the database. */
export async function removeOwnButton(slot: Slot): Promise<void> {
  const phone = homeButtons()
  const db = getDB()
  const row = await readMailboxRow(db)
  if (!phone || !row) return
  const { slots = [] } = await phone.status(row.box)
  await phone.own(row.box, slots.filter(s => s.slot !== slot))
  const places = await readPlaces(db)
  delete places[slot]
  await savePlaces(db, places)
}
