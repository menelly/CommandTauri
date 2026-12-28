/*
 * 🧪 The range is not the result. (2026-12-28)
 *
 * One portal's page was read as the bottom of every normal range, dated the day it was imported, so
 * a High could look normal. Every number here is made up; the SHAPE of the page is the real one.
 */
import { extractLabResults, extractCollectionDate } from './lab-parser'
import { checkLabValueSanity } from './lab-sanity-check'
import { correctLabValue } from './lab-correction'
import { describeDirection, type SymptomTrend } from '../trend-analysis'

let failed = 0
const check = (what: string, ok: boolean, got: unknown = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`, ok ? '' : JSON.stringify(got))
  if (!ok) failed++
}
const read = (t: string) => extractLabResults(t)
const one = (t: string, name: string) => read(t).find(r => r.testName === name)

// ---- the page as its own PDF text gives it: ends of the range twice, result last ----
const PAGE = `Collected on Jan 9, 2025 08:10 AM
Results
Hemoglobin
Normal range: 12.0 - 16.0 g/dL
12.0
12.0 16.0
16.0
13.4
MCH
Normal range: 27.0 - 33.0 pg
27.0 27.0  33.0 33.0
25.1  Low
Mean Platelet Volume
Normal range: 7.0 - 11.0 fL
7.0 7.0  11.0 11.0
11.9  High
12/28/26, 8:40 AM  Patient Portal - Test Details
`
check('a normal result is the result, not the bottom of the range', one(PAGE, 'Hemoglobin')?.value === 13.4, one(PAGE, 'Hemoglobin'))
check('a Low stays Low', one(PAGE, 'MCH')?.value === 25.1 && one(PAGE, 'MCH')?.flag === 'L', one(PAGE, 'MCH'))
check('a High is not hidden', one(PAGE, 'Mean Platelet Volume')?.value === 11.9 && one(PAGE, 'Mean Platelet Volume')?.flag === 'H', one(PAGE, 'Mean Platelet Volume'))
check('an ordinary platelet VOLUME is not called an emergency', !one(PAGE, 'Mean Platelet Volume')?.needs_typo_check)
check('a real platelet COUNT that low still is', !checkLabValueSanity({ ...one(PAGE, 'Hemoglobin')!, testName: 'Platelet Count', value: 9, valueText: '9', unit: 'K/uL' }).ok)
check('the day of the blood draw, with the month as a word', extractCollectionDate(PAGE) === '2025-01-09', extractCollectionDate(PAGE))
check('"Collection date: September 3, 2024" too', extractCollectionDate('Collection date:  September 3, 2024 10:00 AM') === '2024-09-03')
check('a birth date in words is still not a draw date', extractCollectionDate('Date of birth: Jan 9, 1970') === null)

const cut = one('Hemoglobin\nNormal range: 12.0 - 16.0 g/dL\n12.0\n12.0 16.0\n12/28/26, 8:40 AM Portal\nMCV\nNormal range: 80 - 96 fL\n88\n', 'Hemoglobin')
check('cut off by a page break: left blank and asked about, never guessed', cut?.value === null && cut?.valueText === '' && !!cut?.needs_typo_check, cut)
const side = 'Hemoglobin Hematocrit\nNormal range: 12.0 - 16.0 g/dL Normal range: 36 - 46 %\n12.0 13.4 16.0 36 40 46\nMCV MCH\nNormal range: 80 - 96 fL Normal range: 27 - 33 pg\n88 30\n'
check('two tests side by side each keep their own', one(side, 'Hemoglobin')?.value === 13.4 && one(side, 'Hematocrit')?.value === 40 && one(side, 'MCH')?.value === 30, read(side))

// ---- the card layout ----
const card = (extra: string, value = 20) => `ESR\nResult: ${value} mm/hr\n${extra}Reference range: 4 - 27 mm/hr\nStatus: Final\n`
check('no range ever becomes a test called "4 -"', read('ESR\nReference range: 4 - 27 mm/hr\n').length === 0, read('ESR\nReference range: 4 - 27 mm/hr\n'))
check('the lab says High: High, even inside the printed range', one(card('Interpretation: High\n'), 'ESR')?.flag === 'H', read(card('Interpretation: High\n')))
check('"Interpretation: Normal" is not a flag', one(card('Interpretation: Normal\n'), 'ESR')?.flag === '')
check('a comment line no longer loses the card', one(card('Interpretation: High\nComment: repeat in a month\n', 31), 'ESR')?.value === 31)

// ---- the net under everything: many results sitting exactly on the bottom ----
const lows = 'Sodium 135 mmol/L (135-145)\nPotassium 3.5 mmol/L (3.5-5.1)\nChloride 98 mmol/L (98-107)\nCalcium 9.4 mg/dL (8.6-10.2)\n'
check('several at the exact bottom: each is asked about', read(lows).filter(r => r.needs_typo_check).length === 3, read(lows))
check('just one there: nobody is bothered', read(lows.replace('3.5 mmol', '4.1 mmol').replace('98 mmol', '101 mmol')).every(r => !r.needs_typo_check))

// ---- correcting a result corrects all of it ----
const wrong = { value: 12, value_text: '12.0', reference_low: 12, reference_high: 16, flag: '', is_abnormal: false, needs_typo_check: true }
const high = correctLabValue(wrong, '17.2')
check('typed over: number, High and the question all follow', high.value === 17.2 && high.flag === 'H' && high.is_abnormal === true && !high.needs_typo_check, high)
check('typed back into range: no longer abnormal', correctLabValue(high, '13').is_abnormal === false)
check('words stay words, and keep the lab\'s own flag', correctLabValue({ ...high }, 'Positive').value === null && correctLabValue({ ...high }, 'Positive').flag === 'H')

// ---- the opening sentence of the report ----
const t = (symptomLabel: string, lastDate: string) => ({ symptomLabel, lastDate, earlyAvg: 5, lateAvg: 2 }) as SymptomTrend
const said = describeDirection([t('Swallowing', '2026-07-20'), t('Fatigue', '2026-12-20')], [], 1, '2026-12-28')
check('a series that stopped says when', said.includes('swallowing (5.0 → 2.0, last logged 2026-07-20)'), said)
check('one still being logged comes first, without a date', said.indexOf('fatigue (5.0 → 2.0)') > 0 && said.indexOf('fatigue') < said.indexOf('swallowing'), said)
check('and the reader is told', said.includes('1 of these was last logged more than 30 days'), said)
check('all current: no such sentence', !describeDirection([t('Fatigue', '2026-12-20')], [], 0, '2026-12-28').includes('last logged'))
check('no end date on the report: no claim about it', !describeDirection([t('Fatigue', '2026-07-20')], [], 0, '?').includes('last logged'))

if (failed) { console.error(`${failed} failed`); process.exit(1) }
