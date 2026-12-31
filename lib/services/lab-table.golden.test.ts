/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * lab-table.golden.test.ts: "normal" is where things hide.
 * 🔒 Every number here is made up.
 */
import { looksMisread, describeEarlier, labKey, labRows, whereInRange, type LabInput } from './lab-table'

let failed = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
  if (!ok) failed++
}
const lab = (date: string, test_name: string, value: number, lo: number | null, hi: number | null, unit = 'u'): LabInput =>
  ({ date, test_name, value, value_text: String(value), unit, reference_low: lo, reference_high: hi })

console.log('\n📍 where it sits')
check('exactly on the floor', whereInRange({ value: 10, reference_low: 10, reference_high: 20 }), 'at the very bottom of the range')
check('just above it', whereInRange({ value: 10.8, reference_low: 10, reference_high: 20 }), 'near the bottom of the range')
check('the middle says nothing, and never says "normal"', whereInRange({ value: 15, reference_low: 10, reference_high: 20 }), '')
check('near the top', whereInRange({ value: 19.5, reference_low: 10, reference_high: 20 }), 'near the top of the range')
check('outside', [whereInRange({ value: 9, reference_low: 10, reference_high: 20 }), whereInRange({ value: 21, reference_low: 10, reference_high: 20 })], ['below the range', 'above the range'])
check('a range from 0 has no floor to sit on', whereInRange({ value: 0.1, reference_low: 0, reference_high: 10 }), '')
check('only an upper limit', [whereInRange({ value: 3, reference_low: null, reference_high: 34 }), whereInRange({ value: 33, reference_low: null, reference_high: 34 })], ['', 'near the top of the range'])
check('no range, no claim', whereInRange({ value: 5, reference_low: null, reference_high: null }), '')

console.log('\n📉 what it did')
const now = lab('2026-11-01', 'Free T4', 10, 10, 20)
check('three falls in a row', describeEarlier(now, [lab('2026-08-01', 'T4, FREE', 11, 10, 20), lab('2026-03-01', 'Free T4', 12, 10, 20)]), '11 (2026-08-01), 12 (2026-03-01). Fell each time since 2026-03-01.')
check('two draws are not a trend', describeEarlier(now, [lab('2026-08-01', 'x', 11, 10, 20)]), '11 (2026-08-01)')
check('up and down is just the numbers', describeEarlier(now, [lab('2026-08-01', 'x', 11, 10, 20), lab('2026-03-01', 'x', 9, 10, 20)]), '11 (2026-08-01), 9 (2026-03-01)')
check('a different lab range breaks the run', describeEarlier(now, [lab('2026-08-01', 'x', 11, 10, 20), lab('2026-03-01', 'x', 12, 7, 13)]), '11 (2026-08-01), 12 (2026-03-01)')
check('a different unit is not comparable', describeEarlier(now, [lab('2026-08-01', 'x', 11, 10, 20, 'other')]), '')

console.log('\n🤝 who it is with')
check('one test, three spellings', [labKey('T4, FREE'), labKey('Free T4'), labKey('FREE T4')].every(k => k === labKey('free t4')), true)
check('TSH by its long name', labKey('Thyroid Stimulating Hormone'), 'tsh')
check('total T3 is not free T3', labKey('TOTAL T3') === labKey('T3, FREE'), false)
const rows = labRows([
  lab('2026-11-01', 'Zinc', 5, 1, 9), lab('2026-11-01', 'T4, FREE', 10, 10, 20), lab('2026-11-01', 'Ferritin', 50, 10, 200),
  lab('2026-11-01', 'TSH', 3, 1, 5), lab('2026-11-01', 'T4, FREE', 10, 10, 20), lab('2026-08-01', 'FREE T4', 11, 10, 20), lab('2026-01-01', 'Free T4', 12, 10, 20),
  lab('2025-01-01', 'Old Test', 1, 0, 2),
], '2026-10-01', '2026-12-31')
check('partners print together, the rest after', rows.map(r => r.name), ['TSH', 'T4, FREE', 'Ferritin', 'Zinc'])
check('a slide that started before the report still shows', rows[1].earlier, '11 (2026-08-01), 12 (2026-01-01). Fell each time since 2026-01-01.')
check('and it says where it landed', rows[1].where, 'at the very bottom of the range')

check('an IV bag from an ER report is not a lab', labRows([lab('2026-11-01', '00) Sodium Chloride', 0.9, 4, null), lab('2026-11-01', '25-OH Vitamin D', 40, 30, 100)], '2026-10-01', '2026-12-31').map(r => r.name), ['25-OH Vitamin D'])

console.log('\n🪤 saved before 1.1.2, and wrong')
const res = (value: number, low: number, test_name = 'Examplium') => ({ test_name, value, reference_low: low })
check('a page of range-bottoms is a misread', looksMisread({ results: [res(12, 12), res(4, 4), res(80, 80), res(9, 4)] }), true)
check('one on the line is just a result', looksMisread({ results: [res(12, 12), res(5, 4), res(85, 80)] }), false)
check('a test called "4 -"', looksMisread({ results: [res(27, 0, '4 -')] }), true)
check('names in any alphabet are names', looksMisread({ results: [res(27, 0, 'Глюкоза')] }), false)

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ lab-table: all good')
process.exit(failed ? 1 : 0)
