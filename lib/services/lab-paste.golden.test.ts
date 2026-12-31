/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * lab-paste.golden.test.ts: a pasted table. 🔒 Every number here is made up.
 */
import { parsePastedLabs } from './lab-paste'

let failed = 0
function check(name: string, got: unknown, want: unknown = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
  if (!ok) failed++
}
const short = (t: string) => parsePastedLabs(t).labs.map(l => [l.testName, l.valueText, l.unit, l.referenceLow, l.referenceHigh, l.flag])
const want = [['Hemoglobin', '11.1', 'g/dL', 12, 16, 'L'], ['WBC', '5.3', 'K/uL', 4, 10, '']]

console.log('\n📋 one table, however it was copied')
check('tabs, with a heading', short('Test\tResult\tFlag\tReference Range\tUnits\nHemoglobin\t11.1\tL\t12.0-16.0\tg/dL\nWBC\t5.3\t\t4.0-10.0\tK/uL'), want)
check('bars, from an AI', short('| Component | Your value | Standard range | Units |\n|---|---|---|---|\n| Hemoglobin | 11.1 L | 12.0 - 16.0 | g/dL |\n| WBC | 5.3 | 4.0 - 10.0 | K/uL |'), want)
check('commas', short('Name,Value,Units,Range\nHemoglobin,11.1,g/dL,12.0-16.0\nWBC,5.3,K/uL,4.0-10.0'), want)
check('wide gaps', short('Hemoglobin    11.1  L   12.0-16.0  g/dL\nWBC    5.3    4.0-10.0  K/uL'), want)
check('single spaces, range first', short('Hemoglobin 11.1 L 12.0-16.0 g/dL\nWBC 5.3 4.0-10.0 K/uL'), want)
check('single spaces, unit first', short('Hemoglobin: 11.1 g/dL 12.0-16.0\nWBC 5.3 K/uL (4.0 - 10.0)'), want)
check('the range is never read as the result', short('WBC 5.3 4.0 - 10.0 K/uL')[0][1], '5.3')

console.log('\n🔤 more than plain numbers')
check('words, less-thans and titers', short('Test\tResult\tReference\nRheumatoid factor\tNegative\tNegative\nCRP\t<1.0\t<5.0\nANA titer\t1:160\t<1:40'),
  [['Rheumatoid factor', 'Negative', '', null, null, ''], ['CRP', '<1.0', '', null, 5, ''], ['ANA titer', '1:160', '', null, null, '']])
check('names with numbers and commas in them', short('Vitamin D, 25-Hydroxy 31 ng/mL 30-100\nVitamin B12 400 pg/mL 200-900').map(r => [r[0], r[1]]), [['Vitamin D, 25-Hydroxy', '31'], ['Vitamin B12', '400']])
check('last time\'s number is not this time\'s', short('Test\tPrevious Result\tCurrent Result\tUnits\nWBC\t9.9\t5.3\tK/uL')[0][1], '5.3')
check('a slipped decimal gets asked about', parsePastedLabs('WBC 53 K/uL 4.0-10.0').labs[0].needs_typo_check === true)

console.log('\n🙋 what it cannot read is handed back')
const mixed = parsePastedLabs('CBC with differential\nWBC 5.3 4.0-10.0 K/uL\nSpecimen looked fine')
check('named, not dropped', [mixed.labs.length, mixed.unread], [1, ['CBC with differential', 'Specimen looked fine']])
check('the day it was drawn is not a mystery line', parsePastedLabs('Collected: 11/02/2026 9:15 AM\nWBC 5.3 4.0-10.0 K/uL').unread, [])
check('two results and no heading: not ours to pick', parsePastedLabs('WBC\t5.3\t6.1\tK/uL').labs.length, 0)
check('a diary is not a lab report', parsePastedLabs('Slept 7 hours\nDiagnosed with lupus in 2012\nSurgery - 2020\nTook 2 pills at 9:30').labs.length, 0)
check('dates are not results', parsePastedLabs('Appendectomy   2012-03-04   Denver').labs.length, 0)

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ lab-paste: all good')
process.exit(failed ? 1 : 0)
