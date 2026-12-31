/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * mcp-records.golden.test.ts: labs, history and imaging through the AI door.
 * 🔒 Every number, name and place here is made up.
 */
import { standingReads, prepareRecordEdit, prepareRecords, rangeEnds, secondReads, HISTORY, IMAGING, LABS, type RecordKind } from './mcp-records'
import { againstOwn, labRows, ownHistoryLines, type LabInput } from './lab-table'
import { canonicalizeTrackerRow, matchesSubcategoryFilter } from './mcp-tracker-shapes'
import { GUIDES } from './mcp-field-guide'

let failed = 0
function check(name: string, got: unknown, want: unknown = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
  if (!ok) failed++
}
let n = 0
const ctx = { now: '2026-11-20T15:00:00.000Z', today: '2026-11-20', newId: () => `t${n++}` }
const add = (kind: RecordKind, entry: any, existing: any[] = [], date = '2026-11-20') => prepareRecords(kind, date, entry, existing, ctx) as any
const lab = (row: any, existing: any[] = []) => add(LABS, { results: [{ test_name: 'Examplium', ...row }] }, existing)
const row = (r: any) => r.toAdd[0].content.results[0]
const says = (r: any, bit: string) => r.ok === false && r.errors.some((e: string) => e.includes(bit))
const read = { by: 'Claude Opus 5.6', means: 'In range, but low for them.' }

console.log('\n🧪 layer 1: what the paper says, copied')
const cbc = add(LABS, { report_name: 'CBC', lab_name: 'Denver General', results: [
  { test_name: 'Hemoglobin', value: 13.3, unit: 'g/dL', reference_low: 12, reference_high: 16, ai_read: { ...read, worth_attention: true } },
  { test_name: 'RBC', value: '5.31', unit: 'M/uL', reference_text: '3.90-5.30', flag: 'H' },
  { test_name: 'Rheumatoid factor', value: 'Negative' }, { test_name: 'ANA titer', value: '1:160', reference_text: '<1:40', flag: 'Abnormal' }, { test_name: 'CRP', value: '<1.0', unit: 'mg/L', reference_high: 5 },
], ai_read: { ...read, ask_about: 'Iron studies?', tell_apart: 'Ferritin.' }, my_read: 'High for me.' })
check('a whole report is one saved row', [cbc.toAdd.length, cbc.added.length, cbc.toAdd[0].subcategory.startsWith('lab-results-lab-ai-')], [1, 5, true])
const c = cbc.toAdd[0].content
check('it is marked, and keeps where it came from', [c.source, c.filename, c.labName, c.date], ['ai-mcp', 'CBC · Denver General', 'Denver General', '2026-11-20'])
check("words stay words, and '<' stays", c.results.map((r: any) => r.value_text), ['13.3', '5.31', 'Negative', '1:160', '<1.0'])
check('a titer is not the number 1', c.results.map((r: any) => r.value), [13.3, 5.31, null, null, 1])
check("the report's own flags, and none invented", c.results.map((r: any) => r.flag), ['', 'H', '', 'ABNORMAL', ''])
check('a missing range stays blank', [c.results[2].reference_text, c.results[2].reference_low, c.results[2].unit], ['', null, ''])
check('ranges as printed', [rangeEnds('3.90-5.30'), rangeEnds('<5'), rangeEnds('> or = 60'), rangeEnds('Negative'), rangeEnds('<1:40'), rangeEnds('<10:40'), rangeEnds('4,000 - 10,000')],
  [{ low: 3.9, high: 5.3 }, { low: null, high: 5 }, { low: 60, high: null }, { low: null, high: null }, { low: null, high: null }, { low: null, high: null }, { low: 4000, high: 10000 }])
check('a value that brought its unit along', [row(lab({ value: '4.1 mmol/L', unit: 'mmol/L' })).value_text, row(lab({ value: '1,250', unit: 'pg/mL' })).value], ['4.1', 1250])

const urine = add(LABS, { report_name: 'Urinalysis', results: [{ test_name: 'Color', value: 'Yellow' }, { test_name: 'Ketones', value: 'Trace', reference_text: 'Negative', flag: 'A' }, { test_name: 'Protein', value: '2+' }, { test_name: 'WBC', value: '0-2', unit: '/hpf', reference_text: '0-5' }] })
check('a report that is all words', urine.toAdd[0]?.content.results.map((r: any) => [r.value_text, r.value, r.flag]), [['Yellow', null, ''], ['Trace', null, 'ABNORMAL'], ['2+', null, ''], ['0-2', null, '']])
check('and nothing to ask about it', urine.pleaseCheck, [])

const pocto = add(LABS, { results: [ // Poctobot's practice set, all made up
  { test_name: 'TIBC', value: 388, unit: 'ug/dL', reference_text: '250-400', ai_read: { by: 'Claude Opus 5.6', means: 'In range, but nearly every carrier is empty.', worth_attention: true } },
  { test_name: 'Specific Gravity', value: 1.007 }, { test_name: 'Specific gravity, second cup', value: '1.010' },
  { test_name: 'Bilirubin', value: 0.18, reference_text: '<=1.00' }, { test_name: 'eGFR', value: '>=60', reference_text: '>=60' }, { test_name: 'A/G Ratio', value: 1.4 },
] })
check('every decimal survives, and a missing range stays missing', pocto.toAdd[0]?.content.results.map((r: any) => [r.value_text, r.reference_text, r.reference_low, r.reference_high, r.flag]),
  [['388', '250-400', 250, 400, ''], ['1.007', '', null, null, ''], ['1.010', '', null, null, ''], ['0.18', '<=1.00', null, 1, ''], ['>=60', '>=60', 60, null, ''], ['1.4', '', null, null, '']])
check('nothing odd to ask about those', pocto.pleaseCheck, [])

console.log('\n🐙 layer 2: what your AI thinks')
check('disagreeing with the lab is saved, beside an untouched result', [c.results[0].is_abnormal, c.results[0].flag, c.results[0].aiReads[0].worthAttention, c.results[0].aiReads[0].by], [false, '', true, 'Claude Opus 5.6'])
check('and the notice says so', cbc.summary, 'CBC · Denver General, 2026-11-20: 5 lab results added, 2 flagged by the report or its range, 1 in range but your AI thinks worth a look. Marked as AI-added.')
check('the person\'s own read is its own thing', [c.myRead, c.aiReads[0].askAbout, c.aiReads[0].tellApart], ['High for me.', 'Iron studies?', 'Ferritin.'])
check('an unsigned read is sent back', says(add(LABS, { results: [{ test_name: 'X', value: 1 }], ai_read: { means: 'hm' } }), 'your name and model'))

console.log('\n🔎 did you copy that right? (saved, and asked)')
const asks = (r: any, bit: string) => [r.ok, r.toAdd.length, r.pleaseCheck.some((p: string) => p.includes(bit))]
check('flag and range disagree', asks(lab({ value: 129, reference_low: 12, reference_high: 160, flag: 'H' }), 'flag'), [true, 1, true])
check('"normal", but outside the range', asks(lab({ value: 9, reference_low: 12, reference_high: 16, flag: 'Normal' }), 'flag'), [true, 1, true])
check('and the report\'s "Normal" is kept beside the arrow', ((r: any) => [r.flag, r.printed_flag])(row(lab({ value: 9, reference_low: 12, reference_high: 16, flag: 'Normal' }))), ['L', 'Normal'])
check('a slipped decimal', asks(lab({ value: 129, reference_low: 12, reference_high: 16 }), '5×'), [true, 1, true])
check('a range the wrong way round', asks(lab({ value: 5, reference_low: 16, reference_high: 12 }), 'swapped'), [true, 1, true])
check('the printed range and the numbers differ', asks(lab({ value: 5, reference_text: '4-10', reference_low: 3, reference_high: 10 }), 'Which does the report print'), [true, 1, true])
check('nothing to ask about an ordinary one', lab({ value: 5, reference_text: '4-10' }).pleaseCheck, [])

console.log('\n🚫 not a copy of any report')
check('no value', says(lab({}), 'needs a value'))
check('a field nobody knows is named, not dropped', says(lab({ value: 1, is_abnormal: true }), '"is_abnormal"'))
check('a range end that is words', says(lab({ value: 1, reference_low: 'four' }), 'must be a number'))
check('one bad row saves none of them', add(LABS, { results: [{ test_name: 'A', value: 1 }, { test_name: 'B' }] }).ok, false)
check('no results at all', says(add(LABS, { results: [] }), 'at least one'))
check('blood drawn tomorrow', says(add(LABS, { results: [{ test_name: 'A', value: 1 }] }, [], '2026-11-21'), "hasn't happened"))
check('February 30th', says(add(LABS, { results: [{ test_name: 'A', value: 1 }] }, [], '2026-02-30'), 'real date'))

console.log('\n👯 already there')
const again = add(LABS, { results: [{ test_name: 'HEMOGLOBIN', value: '13.30', unit: 'g/dL' }, { test_name: 'Ferritin', value: 20 }] }, [c])
check('same test, day and value is skipped and named', [again.skipped, again.added], [['HEMOGLOBIN 13.30 g/dL'], ['Ferritin 20']])
check('a different value that day is kept, and asked about', asks(add(LABS, { results: [{ test_name: 'Hemoglobin', value: 11, unit: 'g/dL' }] }, [c]), 'two draws'), [true, 1, true])
check('the same value another day is a new result', add(LABS, { results: [{ test_name: 'Hemoglobin', value: 13.3, unit: 'g/dL' }] }, [c], '2026-11-01').added.length, 1)
check('all there: nothing to add', add(LABS, { results: [{ test_name: 'Hemoglobin', value: 13.3 }] }, [c]).toAdd.length, 0)
check('a percent and a count are two tests', add(LABS, { results: [{ test_name: 'Neutrophils %', value: 5 }, { test_name: 'Neutrophils', value: 5 }] }).added.length, 2)

console.log('\n🏥 history')
const hist = add(HISTORY, { events: [
  { type: 'surgery', title: 'Appendectomy', date: '2012-01-01', dateKnownTo: 'year', location: 'Denver General' },
  { type: 'hospitalization', title: 'Pneumonia', date: '2020-03-02', endDate: '2020-03-06', status: 'resolved', ai_read: read },
] })
check('a whole history in one go, each on its own day', hist.toAdd.map((r: any) => r.date), ['2012-01-01', '2020-03-02'])
check('a year is not dressed up as a day', hist.toAdd[0].content.description, '(Only the year is known: 2012.)')
check('nobody decided a status, so the person can', hist.toAdd.map((r: any) => r.content.status), ['needs_review', 'resolved'])
check('marked by a tag the timeline shows', hist.toAdd[0].content.tags, ['added-by-ai'])
const pastEvent = hist.toAdd[1].content
const twin = add(HISTORY, { type: 'hospitalization', title: 'pneumonia', date: '2020-03-02', description: 'More words' }, [pastEvent])
check('already there: left alone, and told how to change it', [twin.toAdd.length, twin.skipped.length, twin.pleaseCheck[0].includes(pastEvent.id)], [0, 1, true])
check('medicines have their own list', says(add(HISTORY, { type: 'medication', title: 'Examplol' }), 'medication list'))
check('a future surgery must be "scheduled"', [add(HISTORY, { type: 'surgery', title: 'X', date: '2027-01-05' }).ok, add(HISTORY, { type: 'surgery', title: 'X', date: '2027-01-05', status: 'scheduled' }).ok], [false, true])
check('leaving before arriving', says(add(HISTORY, { type: 'hospitalization', title: 'X', date: '2020-03-02', endDate: '2020-03-01' }), 'endDate'))

console.log('\n🩻 imaging')
const mri = add(IMAGING, { study: 'MRI brain', findings: 'A small cyst <5 mm.', impression: 'Benign congenital variant.', ai_read: { ...read, means: 'Benign for most people. Worth asking about with this connective tissue.' } })
const m = mri.toAdd[0].content
check("on the timeline, in the report's own words", [mri.toAdd[0].subcategory.startsWith('medical-events-'), m.type, m.tags, m.description], [true, 'test', ['imaging', 'added-by-ai'], 'Impression: Benign congenital variant.\n\nFindings: A small cyst <5 mm.'])
check('the disagreement is beside it, not in it', [m.aiReads.length, m.description.includes('Worth asking')], [1, false])
check('a scan with no words from the report', says(add(IMAGING, { study: 'MRI brain' }), "own words"))

console.log('\n✏️ fixing one')
const edit = (kind: RecordKind, saved: any, changes: any) => prepareRecordEdit(kind, saved, changes, '2026-11-21T00:00:00Z', '2026-11-21') as any
const fixed = edit(LABS, c, { test_name: 'RBC', value: 5.13 })
const rbc = fixed.updated.results[1]
check('one test, fixed', [rbc.value, rbc.value_text, fixed.updated.results[0].value], [5.13, '5.13', 13.3])
check('the old value is kept', fixed.updated.aiEditHistory[0].previous.RBC.value, 5.31)
check('its old arrow does not outlive the number', [rbc.flag, rbc.is_abnormal], ['', false])
const mirrored = edit(LABS, c, { test_name: 'Hemoglobin', ai_read: { by: 'Another AI', means: 'I disagree with Claude.' } })
check('a second AI is added beside the first', mirrored.updated.results[0].aiReads.map((r: any) => r.by), ['Claude Opus 5.6', 'Another AI'])
check('and the report is untouched', [mirrored.updated.results[0].value, mirrored.changed, mirrored.summary.includes('unchanged')], [13.3, ['aiReads'], true])
check('fixing a number keeps the reads', edit(LABS, c, { test_name: 'Hemoglobin', value: 12.8 }).updated.results[0].aiReads.length, 1)
check('a piece of the range was saved as the name', ((r: any) => [r.test_name, r.value, r.flag, r.aiReads])(edit(LABS, { ...c, results: [{ test_name: '4 -', value: 25, value_text: '25', unit: '', reference_low: null, reference_high: null, reference_text: '', flag: '' }] }, { test_name: '4 -', rename_to: 'ESR', value: 31, reference_text: '4 - 25', flag: 'High' }).updated.results[0]), ['ESR', 31, 'H', undefined])
const oops = c.results[0].aiReads[0].at
const taken = edit(LABS, c, { test_name: 'Hemoglobin', withdraw_ai_read: { at: oops, by: 'Claude Opus 5.6', why: 'I had not read their notes.' }, ai_read: { by: 'Claude Opus 5.6', means: 'The better one.' } })
check('a note taken back is still there, crossed out, with the better one beside it', taken.updated.results[0].aiReads.map((r: any) => [r.means, Boolean(r.withdrawn), r.withdrawn?.why]), [['In range, but low for them.', true, 'I had not read their notes.'], ['The better one.', false, undefined]])
check('and it never reaches paper', JSON.stringify(secondReads([{ content: taken.updated }], [])).match(/In range, but low for them/g)?.length, 1) // the whole-report one still stands
check('it also stops asking for a look', standingReads(taken.updated.results[0]).some(r => r.worthAttention), false)
check('taking back nothing says what there is', says(edit(LABS, c, { test_name: 'Hemoglobin', withdraw_ai_read: { at: 'yesterday', by: 'X' } }), oops))
check('nobody takes one back unsigned', says(edit(HISTORY, pastEvent, { withdraw_ai_read: { at: oops } }), 'your name'))
check('which test?', says(edit(LABS, c, { value: 3 }), 'test_name'))
check('no such test: here is what there is', says(edit(LABS, c, { test_name: 'Zinc', value: 3 }), 'Hemoglobin, RBC'))
check('an event', [edit(HISTORY, pastEvent, { status: 'ongoing' }).updated.status, edit(HISTORY, pastEvent, { status: 'ongoing' }).updated.aiEditHistory[0].previous], ['ongoing', { status: 'resolved' }])
check('the mark cannot be edited away', edit(HISTORY, pastEvent, { tags: ['lungs'] }).updated.tags, ['lungs', 'added-by-ai'])
check('an event cannot change its day or its maker', [edit(HISTORY, pastEvent, { date: '2020-01-01' }).ok, edit(HISTORY, pastEvent, { source: 'me' }).ok], [false, false])
check('no change is no change', edit(HISTORY, pastEvent, { status: 'resolved' }).changed, [])

console.log('\n📈 against their own results')
const draw = (date: string, value: number, more: Partial<LabInput> = {}): LabInput => ({ date, test_name: 'RBC', value, value_text: String(value), unit: 'M/uL', ...more })
const past = [draw('2024-02-03', 4.4), draw('2025-05-05', 4.7), draw('2026-08-08', 4.55)]
check('the highest one', againstOwn(draw('2026-11-20', 5.44), past), 'Highest of 4 results since Feb 2024. Up from 4.55 (Aug 2026). Not every result says which lab.')
check('in the middle, it only says which way', againstOwn(draw('2026-11-20', 4.6), past), 'Up from 4.55 (Aug 2026). Not every result says which lab.')
check('another lab is not counted', againstOwn(draw('2026-11-20', 5.44, { lab: 'A' }), [draw('2026-08-08', 6, { lab: 'B' }), draw('2026-07-07', 5, { lab: 'a' })]), 'Up from 5 (Jul 2026).')
check('another unit is not compared', againstOwn(draw('2026-11-20', 5.44), [draw('2026-08-08', 450, { unit: '%' })]), '')
check('"<5" is not a point on a line', againstOwn(draw('2026-11-20', 5, { value_text: '<5' }), past), '')
check('the first one ever says nothing', againstOwn(draw('2026-11-20', 5.44), []), '')
check('the AI gets told too', ownHistoryLines([{ date: '2026-11-20', results: [draw('2026-11-20', 4)] }], [{ date: 'x', results: past }])[0].startsWith('RBC 4: Lowest of 4'))
check('a percent and a count both reach the printout', labRows([draw('2026-11-20', 60, { test_name: 'Neutrophils', unit: '%' }), draw('2026-11-20', 5, { test_name: 'Neutrophils' })], '2026-11-01', '2026-11-30').length, 2)

console.log('\n🖨️ on paper')
const paper = secondReads([{ date: '2026-11-20', content: JSON.stringify(c) }], [m, { title: 'Nothing said', date: '2020-01-01' }])
check('the person first, then the AI by name, and only what has a read', [paper.length, paper[0].lines[0], paper[0].lines[1].startsWith('Claude Opus 5.6 (AI), 2026-11-20: ')], [2, 'Patient: High for me.', true])

console.log('\n🚪 the door knows them')
check('hundreds of rows, one tracker', [canonicalizeTrackerRow('user', 'lab-results-lab-1'), canonicalizeTrackerRow('user', 'medical-events-medical-1')].map(t => [t.subcategory, t.specialAddable]), [['lab-results', true], ['medical-events', true]])
check('and reading by name finds them', matchesSubcategoryFilter('user', 'lab-results-lab-1', 'lab-results'))
check("each has a guide, with Ren's question in it", [LABS, HISTORY, IMAGING].every(k => GUIDES[k].about.includes("why should a doctor look twice") && GUIDES[k].about.includes('what the paper actually says')))

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ mcp-records: all good')
process.exit(failed ? 1 : 0)
