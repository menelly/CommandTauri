/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * report-facts.golden.test.ts: "Syncope: 0" after a ticked faint. Never again.
 * 🔒 Every entry here is made up.
 */
import {
  describeFaint, describeFields, energyAfterMovement, EXTRA_SECTIONS, glucoseFacts, hasBloodInUrine, headPainRescueMeds, isAnaphylaxis, isCaudaEquinaPattern,
  isDisabilityRow, isEmploymentRow, isMissedWorkRow, isMultiRescue, isSyncope, meanOrNull, medScheduleParts, movementEnergy, sensorFacts,
  neededEmergencyCare, usedEpinephrine,
} from './report-facts'
import { isLeftOut, savedAnalysisFits, tagsToOffer, withoutTaggedRows, withoutTags } from './report-leave-outs'
import { dosesByName, summarizeAdherence } from '../medications/adherence'

let failed = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
  if (!ok) failed++
}

console.log('\n❤️ fainting')
check('the ticked symptom counts', isSyncope({ symptoms: ['Dizziness', 'Syncope (full faint)'] }), true)
check('the episode type still counts', isSyncope({ episodeType: 'syncope' }), true)
check('a near-faint is not a faint', isSyncope({ symptoms: ['Pre-syncope (near-faint)'] }), false)
check('nothing said', [isSyncope({}), isSyncope(null)], [false, false])
check('"No, I stayed awake" wins', [isSyncope({ episodeType: 'syncope', locOccurred: false }), describeFaint({ episodeType: 'syncope', locOccurred: false, locDurationMin: 2 })], [false, ''])
check('minutes out is a faint', [isSyncope({ locDurationMin: 2 }), isSyncope({ locDurationMin: 0 })], [true, false])
check('the whole story', describeFaint({ episodeType: 'syncope', locDurationMin: 2, positionAtOnset: 'standing', prodromeSymptoms: ['Hot Flush', 'Sense of Doom'], locWitnessed: true, locInjury: 'left elbow' }),
  'unconscious about 2 minutes; started while standing; warning signs: hot flush, sense of doom; someone saw it; hurt: left elbow')
check('half a minute reads as seconds', describeFaint({ locDurationMin: 0.5 }), 'unconscious about 30 seconds')
check('"No Warning" is an answer', describeFaint({ episodeType: 'syncope', prodromeSymptoms: ['No Warning'] }), 'no warning')
check('a faint with nothing else filled in says nothing', describeFaint({ episodeType: 'syncope' }), '')
check('nobody saw it is not the same as not asked', [describeFaint({ episodeType: 'syncope', locWitnessed: false }), describeFaint({ episodeType: 'syncope', locWitnessed: undefined })], ['nobody saw it', ''])
check('positions read like English', ['sleep', 'transitioning', 'unknown'].map(p => describeFaint({ episodeType: 'syncope', positionAtOnset: p })), ['started during sleep', 'started while changing position', ''])
check('a near-faint gets no faint story', describeFaint({ episodeType: 'presyncope', prodromeSymptoms: ['Dizziness'] }), '')

console.log('\n🤯 head pain')
check('the monthly shot is not a rescue', headPainRescueMeds({ rescueMedicationsTaken: ['cgrp-injectable', 'sumatriptan'] }), ['sumatriptan'])
check('one rescue plus a preventive is not two rescues', isMultiRescue({ rescueMedicationsTaken: ['cgrp-injectable', 'sumatriptan'], rescueRedosed: true }), false)
check('two real rescues are', isMultiRescue({ rescueMedicationsTaken: ['rimegepant', 'sumatriptan'] }), true)
check('a second dose of the same one still counts', isMultiRescue({ rescueMedicationsTaken: ['sumatriptan'], rescueRedosed: true }), true)

console.log('\n🚽 💉 the same fact in two places')
check('blood picked in the dropdown', hasBloodInUrine({ urinaryType: 'blood' }), true)
check('blood ticked in the box', hasBloodInUrine({ bloodInUrine: true }), true)
check('no blood', hasBloodInUrine({ urinaryType: 'frequent' }), false)
check('EpiPen as a food-reaction chip', usedEpinephrine({ treatmentGiven: ['EpiPen / Epinephrine auto-injector'] }), true)
check('EpiPen as a skin chip', usedEpinephrine({ treatmentApplied: ['Epinephrine (EpiPen)'] }), true)
check('an EpiPen means anaphylaxis was treated', isAnaphylaxis({ episodeType: 'moderate', treatmentGiven: ['EpiPen / Epinephrine auto-injector'] }), true)
check('ER chips', [neededEmergencyCare({ treatmentGiven: ['Called 911'] }), neededEmergencyCare({ treatmentApplied: ['ER / urgent care'] }), neededEmergencyCare({ treatmentGiven: ['Rest and monitoring'] })], [true, true, false])
check('cauda equina needs a back', [isCaudaEquinaPattern({ painLocations: ['Left knee'], legWeakness: true, bowelBladderChanges: true }), isCaudaEquinaPattern({ painLocations: ['Lower back'], saddleAnesthesia: true })], [false, true])

console.log('\n🤐 silence is not a zero')
check('no average of nothing', meanOrNull([]), null)
check('untouched 5 and 5 is not an answer', movementEnergy([{ energyBefore: 5, energyAfter: 5 }]), { rated: 0, dropped: 0, before: null, after: null, untouched: 1 })
check('a real drop shows', movementEnergy([{ energyBefore: 6, energyAfter: 2 }, { energyBefore: 5, energyAfter: 5 }, {}]), { rated: 1, dropped: 1, before: 6, after: 2, untouched: 1 })
check('unticked boxes print nothing', describeFields([{ erVisit: false }, {}], [{ field: 'erVisit', label: 'ER', kind: 'yes' }]), [])
check('a 0 pain that nobody chose is left out', describeFields([{ pain: 0, flow: 'none', bbt: 97.6, date: '2026-12-01' }], EXTRA_SECTIONS.find(s => s.key === 'reproductive-health')!.fields), ['Basal body temperature: 97.6 on 2026-12-01'])

console.log('\n😮‍💨 the crash comes later')
const am = (day: number, spoons: number) => ({ date: `2026-12-0${day}`, spoons })
check('two days after counts, and quiet days are the comparison', energyAfterMovement(['2026-12-01'], [am(1, 8), am(2, 8), am(3, 2), am(7, 5), am(8, 6)]), { movement: { days: 1, lower: 1 }, rest: { days: 2, lower: 1 } })
check('no energy logged afterward is not "fine"', energyAfterMovement(['2026-12-01'], [am(1, 8)]), { movement: { days: 0, lower: 0 }, rest: { days: 0, lower: 0 } })

console.log('\n🧃 juice for a low is not a snack')
const juice = glucoseFacts([{ blood_glucose: 52, carbs: 15, treated_low: true }, { carbs: 40 }, { treated_low: true }])
check('kept apart', [juice.carbEntries, juice.carbTotal, juice.lowTreatments, juice.lowTreatmentCarbs], [1, 40, 2, 15])

console.log('\n🩸 glucose')
const g = glucoseFacts([
  { entry_date: '2026-12-01', entry_time: '08:00', blood_glucose: 31 },
  { entry_date: '2026-12-02', entry_time: '09:00', blood_glucose: '190', carbs: 30, insulin_type: 'rapid', insulin_amount: 2 },
  { entry_date: '2026-12-02', entry_time: '12:00', blood_glucose: 65, insulin_type: 'rapid', insulin_amount: 1.5 },
  { entry_date: '2026-12-03', entry_time: '12:00', carbs: 15 },
])
check('a scary number prints as itself', [g.min, g.lows[g.lows.length - 1]], [31, { date: '2026-12-01', time: '08:00', value: 31 }])
check('counts', [g.readings, g.max, g.below70, g.below54, g.above180, g.days], [3, 190, 2, 1, 1, 3])
check('newest low first', g.lows[0].value, 65)
check('insulin and carbs', [g.insulin, g.carbEntries, g.carbTotal], [[{ type: 'rapid', doses: 2, units: 3.5 }], 2, 45])
check('blank glucose is not a zero', glucoseFacts([{ blood_glucose: '' }, { carbs: 10 }]).readings, 0)

console.log('\n📈 sensor readings')
const day = sensorFacts([{ date: '2026-12-01', content: { sources: {
  dexcom: [[0, 40, 'lo'], [5, 60], [10, 100], [15, 180], [20, 200], [25, 260], [30, 400, 'hi'], [35, 70], [40, 53], [45, 120]],
  nightscout: [[0, 100]],
} } }])!
check('the same sensor arriving twice counts once', [day.readings, day.sources], [10, ['dexcom']])
check('every reading lands in exactly one band', [day.below54, day.from54to69, day.inRange, day.from181to250, day.above250], [20, 10, 40, 10, 20])
check('"Low" is kept as Low, never called a 40', [day.saidLow, day.saidHigh, day.lowest, day.highest], [1, 1, 53, 260])
check('no sensor, no section', [sensorFacts([]), sensorFacts([{ date: '2026-12-01', content: { sources: {} } }])], [null, null])

console.log('\n💊 one line per medicine')
const med = (id: string, name: string, takenDays: number, expectedDays: number) => ({ id, name, takenDays, expectedDays, missedDates: [], skips: [], rate: 0 })
check('morning, evening and re-added are one medicine', dosesByName([med('a@8', 'Examplol (8:00 AM)', 27, 30), med('a@8pm', 'Examplol (8:00 PM)', 28, 30), med('b', 'examplol', 1, 1), med('c', 'Otheril', 5, 6)]),
  [{ name: 'Examplol', taken: 56, expected: 61, skipped: '' }, { name: 'Otheril', taken: 5, expected: 6, skipped: '' }])
const days = summarizeAdherence([
  { date: '2026-12-01', expected: [{ id: 'a', name: 'Examplol' }], taken: {}, skipped: { a: { at: '', reason: 'Pharmacy was out' } } },
  { date: '2026-12-02', expected: [{ id: 'a', name: 'Examplol' }], taken: { a: '' } }, { date: '2026-12-03', expected: [{ id: 'a', name: 'Examplol' }], taken: {} },
])
check('skipped with a reason is an answer; an untouched day is not', [days.loggedDays, dosesByName(days.perMed)[0].skipped], [2, '1 (Pharmacy was out 1)'])

console.log('\n💼 💊 finding the records')
check('missed work, one row each', [isMissedWorkRow('missed-work-missed-1-a'), isEmploymentRow('employment-history-emp-1'), isDisabilityRow('disability-application-app-1')], [true, true, true])
check('the older names too', [isMissedWorkRow('missed-work'), isEmploymentRow('employment-history'), isDisabilityRow('disability-applications')], [true, true, true])
check('dose times come from the times', medScheduleParts({ time: 'with food', reminderTimes: ['8:00 AM', '8:00 PM'] }), { times: ['8:00 AM', '8:00 PM'], note: 'with food' })

console.log('\n📋 lines a doctor can read')
check('latest and range', describeFields([{ tsh: 6.4, date: '2026-10-01' }, { tsh: 2.1, date: '2026-12-01' }], [{ field: 'tsh', label: 'TSH', kind: 'num' }]), ['TSH: latest 2.1 on 2026-12-01, range 2.1 to 6.4 (2 recorded)'])
check('thoughts of harm never ride along with a postpartum report', /thoughtsOfHarm|intrusive|moodLow/.test(JSON.stringify(EXTRA_SECTIONS)), false)

console.log('\n🏷️ leaving out a tag, in every shape')
const priv = { id: 'a', tags: ['private'] }, ok = { id: 'b', tags: ['x'] }
check('list inside', withoutTags({ entries: [priv, ok] }, ['private']), { entries: [ok] })
check('bare list', withoutTags([priv, ok], ['private']), [ok])
check('one entry per row', withoutTags(priv, ['private']), null)
check('one entry, saved as text', withoutTags(JSON.stringify(priv), ['private']), null)
check('untagged stays', withoutTags(ok, ['private']), ok)
check('NOPE is left out without being ticked, any spelling', [' Nope ', 'NOPE', 'nope'].map(t => withoutTags({ entries: [{ tags: [t] }, ok] })), [1, 2, 3].map(() => ({ entries: [ok] })))
check('I KNOW stays in: it is real data', isLeftOut({ tags: ['I KNOW'] }), false)
check('an empty day stays an empty day', [withoutTags([], ['private']), withoutTags({ entries: [] }, ['private'])], [[], { entries: [] }])
check('words that are not JSON stay (a journal entry)', withoutTags('dear diary', ['private']), 'dear diary')
const lastOneWasPrivate = { subcategory: 'pain', tags: ['private'], content: { entries: [{ id: 1 }, { id: 2, tags: ['private'] }] } }
check("a row's tags belong to its last entry, so they never speak for the others", withoutTaggedRows([lastOneWasPrivate], ['private']).map(r => r.content.entries.length), [1])
const nested = (list: any[]) => ({ entries: JSON.stringify(list) })
check('the list saved as text inside the wrapper', withoutTags(nested([{ id: 1, tags: ['nope'] }, ok])), { entries: [ok] })
check('...every one left out', withoutTags(nested([{ id: 1, tags: ['nope'] }])), null)
check('...nothing to leave out: untouched', withoutTags(nested([ok])), nested([ok]))
check('...and the saved analysis does not fit', savedAnalysisFits({ rows: [{ subcategory: 'pain', content: nested([{ tags: ['nope'] }, ok]) }], untickedKeys: [], chosenTags: [], runAt: '2026-02-01', skippedNope: false }), false)
check("an entry's own empty list wins over the row's leftover tags", withoutTaggedRows([{ tags: ['nope'], content: { entries: [{ id: 1, tags: [] }] } }]).length, 1)
check('the list to pick from: entry tags, row-only tags, no NOPE, none of the app\'s own labels', tagsToOffer([
  { content: { entries: [{ tags: ['cake', 'Nope'] }, { tags: ['work'] }] }, tags: ['stale'] }, { content: { note: 'x' }, tags: ['private', 'auto-added'] },
], ['auto-added']), ['cake', 'private', 'work'])
check('one entry with its tags on the row: left out', withoutTaggedRows([{ tags: ['nope'], content: { text: 'x' } }]), [])

// may the report reprint the saved analysis of everything?
const row = (subcategory: string, tags: string[] = [], updated_at = '2026-01-01') => ({ subcategory, content: { tags }, metadata: { updated_at } })
const fits = (o: any) => savedAnalysisFits({ rows: [row('pain'), row('anxiety-7')], untickedKeys: [], chosenTags: [], runAt: '2026-02-01', skippedNope: true, ...o })
check('nothing left out: yes', fits({}), true)
check('an unticked tracker that has entries: no', fits({ untickedKeys: ['anxiety'] }), false)
check('an unticked tracker with nothing in it: yes', fits({ untickedKeys: ['seizure'] }), true)
check('a tag was chosen: no', fits({ chosenTags: ['private'] }), false)
check('NOPE that the analysis already skipped: yes', fits({ rows: [row('pain', ['nope'])] }), true)
check('NOPE added after the analysis: no', fits({ rows: [row('pain', ['nope'], '2026-03-01')] }), false)
check('NOPE and an older analysis that read everything: no', fits({ rows: [row('pain', ['nope'])], skippedNope: false }), false)

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ report-facts: all good')
process.exit(failed ? 1 : 0)
