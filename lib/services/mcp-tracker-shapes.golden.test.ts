/*
 * Golden tests for MCP tracker shapes & expanded field guides.
 * Run via: node scripts/run-goldens.mjs
 */

import {
  canonicalizeTrackerRow,
  matchesSubcategoryFilter,
  findRowPerEntrySpec,
  isDiabetesTarget,
  isAdherenceTarget,
  parseRowEntryContent,
  parseDiabetesRowContent,
  buildDiabetesEntry,
  resolveMedicationDoseTarget,
  mergeAdherenceDose,
  pickMedicationByName,
  slotBucket,
  describeMedicationProposal,
  applyMedicationEdit,
} from './mcp-tracker-shapes'
import { checkAgainstGuide, fieldsThatMayBeLeftOut, GUIDES } from './mcp-field-guide'
import { checkEntryShape } from './mcp-entry-shape'

let passed = 0
let failed = 0

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  PASS: ${name}`)
  } else {
    failed++
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('\n[mcp-tracker-shapes.golden.test.ts]')

// 1. Canonicalization in chaos_list_trackers
const hyd = canonicalizeTrackerRow('tracker', 'hydration-hydration-1716000000')
assert('hydration row collapses to tracker/hydration', hyd.category === 'tracker' && hyd.subcategory === 'hydration' && hyd.rowPerEntryAddable === true)

const lines = canonicalizeTrackerRow('tracker', 'lines-tubes-1716000001')
assert('lines-tubes row collapses to tracker/lines-tubes', lines.subcategory === 'lines-tubes' && lines.rowPerEntryAddable === true)

const work = canonicalizeTrackerRow('user', 'missed-work-999')
assert('missed-work row collapses to user/missed-work', work.category === 'user' && work.subcategory === 'missed-work' && work.rowPerEntryAddable === true)

const med = canonicalizeTrackerRow('tracker', 'medications-a4c8e33c-uuid')
assert('medications row collapses but stays read-only', med.subcategory === 'medications' && med.rowPerEntryAddable === false && med.specialAddable === false)

const diab = canonicalizeTrackerRow('health', 'diabetes')
assert('health/diabetes is specialAddable', diab.subcategory === 'diabetes' && diab.specialAddable === true)

const adh = canonicalizeTrackerRow('tracker', 'medication-adherence')
assert('tracker/medication-adherence is specialAddable', adh.subcategory === 'medication-adherence' && adh.specialAddable === true)

// 2. Read filter matching
assert('read filter matches hydration-* when asking for hydration', matchesSubcategoryFilter('tracker', 'hydration-123', 'hydration'))
assert('read filter matches lines-tubes-* when asking for lines-tubes', matchesSubcategoryFilter('tracker', 'lines-tubes-123', 'lines-tubes'))
assert('read filter matches missed-work-* when asking for missed-work', matchesSubcategoryFilter('user', 'missed-work-123', 'missed-work'))
assert('read filter does not cross-match sleep against hydration', !matchesSubcategoryFilter('tracker', 'sleep-123', 'hydration'))

// 3. Storage specs
assert('hydration stringifies content', findRowPerEntrySpec('tracker', 'hydration')?.stringify === true)
assert('lines-tubes stores plain object', findRowPerEntrySpec('tracker', 'lines-tubes')?.stringify === false)
assert('missed-work lives under user category', findRowPerEntrySpec('user', 'missed-work')?.stringify === true)
assert('tracker/missed-work does not match user spec', findRowPerEntrySpec('tracker', 'missed-work') === undefined)
assert('diabetes target requires health/diabetes', isDiabetesTarget('health', 'diabetes') && !isDiabetesTarget('tracker', 'diabetes'))
assert('adherence target requires tracker/medication-adherence', isAdherenceTarget('tracker', 'medication-adherence'))

// 4. Content parsing
assert('parseRowEntryContent reads JSON string', parseRowEntryContent(JSON.stringify({ amount: 250 }))?.amount === 250)
assert('parseRowEntryContent reads plain object', parseRowEntryContent({ deviceType: 'picc' })?.deviceType === 'picc')
assert('parseRowEntryContent rejects malformed JSON', parseRowEntryContent('{bad') === null)
assert('parseDiabetesRowContent reads bare array', parseDiabetesRowContent([{ id: '1', blood_glucose: 112 }]).length === 1)
assert('parseDiabetesRowContent reads stringified array', parseDiabetesRowContent(JSON.stringify([{ id: '1', blood_glucose: 112 }])).length === 1)

// 5. buildDiabetesEntry
const dEntry = buildDiabetesEntry(
  '2026-12-24',
  { id: 'spoofed', source: 'spoofed', blood_glucose: 118, notes: 'post breakfast' },
  '2026-12-24T14:00:00.000Z',
  '09:00',
  'diabetes-ai-1',
)
assert('buildDiabetesEntry stamps app id and source', dEntry.id === 'diabetes-ai-1' && dEntry.source === 'ai-mcp')
assert('buildDiabetesEntry sets entry_date and fallback entry_time', dEntry.entry_date === '2026-12-24' && dEntry.entry_time === '09:00')
assert('buildDiabetesEntry preserves blood_glucose', dEntry.blood_glucose === 118)

// 6. Dose key parity, BID disambiguation, skipped + undo (no overwrites, made-up meds only!)
const onceDailyNoSlot = resolveMedicationDoseTarget(
  { id: 'med-1', name: 'Examplol', dose: '10 mg', reminderTimes: [] },
  'Examplol',
)
assert('0 reminderTimes resolves to bare med.id', onceDailyNoSlot.ok && onceDailyNoSlot.doseKey === 'med-1')

const onceDailyOneSlot = resolveMedicationDoseTarget(
  { id: 'med-2', name: 'Sampletrin', dose: '25 mg', reminderTimes: ['8:00 AM'] },
  'Sampletrin',
)
assert('1 reminderTime resolves to id@slot', onceDailyOneSlot.ok && onceDailyOneSlot.doseKey === 'med-2@8:00 AM')

const bidMed = { id: 'med-3', name: 'Examplol', dose: '10 mg', reminderTimes: ['8:00 AM', '8:00 PM'] }
const bidAmbiguous = resolveMedicationDoseTarget(bidMed, 'Examplol')
assert('BID med with no time is refused with which-dose prompt', bidAmbiguous.ok === false && bidAmbiguous.error.includes('8:00 AM') && bidAmbiguous.error.includes('8:00 PM'))

const bidMorningBucket = resolveMedicationDoseTarget(bidMed, 'Examplol', 'morning')
assert('BID med matches unique morning bucket to 8:00 AM', bidMorningBucket.ok && bidMorningBucket.doseKey === 'med-3@8:00 AM')

const bidExactEvening = resolveMedicationDoseTarget(bidMed, 'Examplol', '8:00 PM')
assert('BID med matches exact 8:00 PM slot', bidExactEvening.ok && bidExactEvening.doseKey === 'med-3@8:00 PM')

const firstDose = mergeAdherenceDose(
  null,
  '2026-12-24',
  { medicationName: 'Examplol', dose: '10 mg', time: '8:00 AM' },
  '2026-12-24T13:00:00.000Z',
  bidMed,
)
assert('first dose links matched med id with time slot', firstDose.ok && firstDose.doseKey === 'med-3@8:00 AM')
assert('first dose formats BID display name', firstDose.ok && firstDose.displayName === 'Examplol (8:00 AM)')

const skippedEvening = mergeAdherenceDose(
  firstDose.ok ? firstDose.content : null,
  '2026-12-24',
  { medicationName: 'Examplol', time: '8:00 PM', action: 'skipped', reason: 'pharmacy was out' },
  '2026-12-24T23:00:00.000Z',
  bidMed,
)
assert('skipped evening preserves morning taken and records skipped reason', skippedEvening.ok && 'med-3@8:00 AM' in skippedEvening.content.taken && skippedEvening.content.skipped?.['med-3@8:00 PM']?.reason === 'pharmacy was out')

const undoEvening = mergeAdherenceDose(
  skippedEvening.ok ? skippedEvening.content : null,
  '2026-12-24',
  { medicationName: 'Examplol', time: '8:00 PM', action: 'undo' },
  '2026-12-24T23:05:00.000Z',
  bidMed,
)
assert('undo removes skipped dose while keeping morning taken', undoEvening.ok && !undoEvening.content.skipped?.['med-3@8:00 PM'] && 'med-3@8:00 AM' in undoEvening.content.taken && !undoEvening.isEmptyDay)

const undoMorning = mergeAdherenceDose(
  undoEvening.ok ? undoEvening.content : null,
  '2026-12-24',
  { medicationName: 'Examplol', time: '8:00 AM', action: 'undo' },
  '2026-12-24T23:06:00.000Z',
  bidMed,
)
assert('undoing last dose marks day empty so row can be deleted', undoMorning.ok && undoMorning.isEmptyDay === true)

// 6b. ✋ A second dose never erases the first (made-up meds only!)
const oneSlot = { id: 'med-2', name: 'Sampletrin', dose: '25 mg', reminderTimes: ['8:00 AM'] }
const noSlot = { id: 'med-1', name: 'Examplol', dose: '10 mg', reminderTimes: [] as string[] }
for (const med of [oneSlot, noSlot]) {
  const am = mergeAdherenceDose(null, '2026-12-24', { medicationName: med.name }, '2026-12-24T13:00:00.000Z', med)
  const day = am.ok ? am.content : null
  const again = (entry: Record<string, unknown>, now: string) =>
    mergeAdherenceDose(day, '2026-12-24', { medicationName: med.name, ...entry }, now, med)
  const lunch = again({ time: 'lunch' }, '2026-12-24T17:00:00.000Z')
  assert(`${med.name}: logging lunch does not overwrite the morning`, am.ok && lunch.ok === false && lunch.error.includes('2026-12-24T13:00:00.000Z'))
  assert(`${med.name}: "skipped" does not erase a dose that was taken`, again({ action: 'skipped' }, '2026-12-24T17:00:00.000Z').ok === false)
  assert(`${med.name}: sending the same dose twice is harmless`, again({}, '2026-12-24T13:00:00.000Z').ok === true)
  assert(`${med.name}: undo still works`, again({ action: 'undo' }, '2026-12-24T17:00:00.000Z').ok === true)
}
const wasSkipped = mergeAdherenceDose(null, '2026-12-24', { medicationName: 'Sampletrin', action: 'skipped' }, '2026-12-24T13:00:00.000Z', oneSlot)
assert('skipped, then taken after all, is fine', wasSkipped.ok && mergeAdherenceDose(wasSkipped.content, '2026-12-24', { medicationName: 'Sampletrin' }, '2026-12-24T15:00:00.000Z', oneSlot).ok)

// 6c. 👯 The same medicine on the list twice, two strengths
const bigAm = { id: 'a', name: 'Examplol', dose: '20 mg', reminderTimes: ['8:00 AM'] }
const smallNoon = { id: 'b', name: 'Examplol', dose: '5 mg', reminderTimes: ['12:00 PM'] }
const pickId = (dose?: string, time?: string, meds = [bigAm, smallNoon]) => {
  const r = pickMedicationByName(meds, dose, time)
  return r.ok ? r.med?.id : 'asks'
}
assert('the dose picks the right one, spaces or not', pickId('5mg') === 'b' && pickId('20 mg') === 'a')
assert('the time picks the right one', pickId(undefined, '12:00 PM') === 'b' && pickId(undefined, 'lunch') === 'b' && pickId(undefined, 'morning') === 'a')
assert('just the name asks instead of guessing', pickId() === 'asks')
assert('a dose that matches neither asks instead of guessing', pickId('7 mg', 'lunch') === 'asks')
assert('one on the list is still just that one', pickId(undefined, undefined, [bigAm]) === 'a' && pickId('7 mg', undefined, [bigAm]) === 'a')
assert('none on the list is still allowed', pickId(undefined, undefined, []) === undefined)

// 6d. 🕛 Noon is not evening
const partsOfDay: [string, string][] = [
  ['12:00 PM', 'afternoon'], ['1:30 p.m.', 'afternoon'], ['12:00 AM', 'morning'], ['8:00 AM', 'morning'], ['8am', 'morning'],
  ['6:00 PM', 'evening'], ['8:00 PM', 'evening'], ['9:30 PM', 'bedtime'], ['20:00', 'evening'], ['8', 'morning'],
  ['PM', 'evening'], ['With dinner', 'evening'], ['lunch', 'afternoon'], ['Afternoon', 'afternoon'], ['At bedtime', 'bedtime'], ['as needed', 'anytime'],
]
for (const [said, part] of partsOfDay) assert(`"${said}" is ${part}`, slotBucket(said) === part)

// 7. Medication list proposal & edit audit history
const prop = describeMedicationProposal('edit', 'Examplol', { id: 'med-3', dose: '10 mg' }, { id: 'hacked', dose: '15 mg' })
assert('proposal ignores protected id and describes dose change', prop.changedFields.length === 1 && prop.changedFields[0] === 'dose' && prop.description.includes('10 mg → 15 mg'))

const editRes = applyMedicationEdit({ id: 'med-3', brandName: 'Examplol', dose: '10 mg', source: 'user' }, { id: 'hacked', dose: '15 mg' }, '2026-12-24T15:00:00Z')
assert('applyMedicationEdit preserves id/source and logs previous dose in aiEditHistory', editRes.updated.id === 'med-3' && editRes.updated.source === 'user' && editRes.updated.dose === '15 mg' && editRes.updated.aiEdited === true && editRes.updated.aiEditHistory[0].previous.dose === '10 mg')

// 8. Field guides
assert('all key trackers have field guides', ['hydration', 'sleep', 'movement', 'sensory', 'lines-tubes', 'diabetes', 'medication-adherence', 'medications', 'missed-work'].every(k => k in GUIDES))
assert('diabetes guide accepts valid reading', checkAgainstGuide('diabetes', { blood_glucose: 124, carbs: 30 }).length === 0)
assert('diabetes guide rejects out-of-range glucose', checkAgainstGuide('diabetes', { blood_glucose: 2 }).length > 0)
assert('lines-tubes guide rejects unknown deviceType', checkAgainstGuide('lines-tubes', { deviceType: 'toaster' }).length > 0)
assert('sleep guide accepts sparse hoursSlept', checkAgainstGuide('sleep', { hoursSlept: 7.5 }).length === 0)
assert('movement guide rejects string energyBefore', checkAgainstGuide('movement', { energyBefore: 'high' }).length > 0)

// 🩸 every shape the diabetes page itself reads, so adding a reading can never write over a day (2026-12-27)
{
  const one = { id: 'a', blood_glucose: 101 }
  const same = (got: unknown) => JSON.stringify(got) === JSON.stringify([one])
  assert('diabetes day: a bare list', same(parseDiabetesRowContent([one])))
  assert('diabetes day: { entries }', same(parseDiabetesRowContent({ entries: [one] })))
  assert('diabetes day: { entries } saved as text', same(parseDiabetesRowContent(JSON.stringify({ entries: [one] }))))
  assert('diabetes day: one single entry', same(parseDiabetesRowContent(one)))
  assert('diabetes day: nothing is nothing', [null, 'null', '', {}, '{}', 'junk', { entries: [] }].every(x => parseDiabetesRowContent(x).length === 0))
}
// 🌤️ the guide says "leave out impact if they did not say", so the shape check may not demand it
{
  const appMade = [{ impact: 4 }, { impact: 7 }, { impact: 2 }]
  assert('weather without an impact is accepted', checkEntryShape({ weatherTypes: ['Rainy'] }, appMade, fieldsThatMayBeLeftOut('weather')).length === 0)
  assert('an impact that is not a number is still refused', checkEntryShape({ impact: 'a lot' }, appMade, fieldsThatMayBeLeftOut('weather')).length === 1)
  assert('a field the guide says nothing about is still asked for', checkEntryShape({}, [{ painIntensity: 4 }], fieldsThatMayBeLeftOut('weather')).length === 1)
  assert('no guide, nothing to leave out', fieldsThatMayBeLeftOut('constructor').length === 0)
}

console.log(`\nResult: ${passed} passed, ${failed} failed\n`)
if (failed > 0) process.exit(1)
