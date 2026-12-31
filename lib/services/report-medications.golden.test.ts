/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * report-medications.golden.test.ts: a medicine added in summer still belongs on a printout in winter.
 * 🔒 Every medicine here is made up.
 */
import { readFileSync } from 'node:fs'
import { medicationsForReport } from './report-medications'

let failed = 0
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`)
  if (!ok) failed++
}
const row = (id: string, date: string, content: any, metadata: any = {}) => ({ date, category: 'tracker', subcategory: `medications-${id}`, content, metadata })
const names = (rows: any[]) => medicationsForReport(rows).map(m => m.brandName)

console.log('\n💊 every medicine, whatever dates the report covers')
check('added 120 days ago, edited yesterday', names([row('1', '2026-08-29', { brandName: 'Examplol', active: true }, { updated_at: '2026-12-26T10:00:00Z' })]), ['Examplol'])
check('added years ago, never touched since', names([row('1', '2023-01-02', { brandName: 'Oldamine', active: true })]), ['Oldamine'])
check('a stopped one is still there, for its own heading', names([row('1', '2024-01-02', { brandName: 'Stoppital', active: false, dateStopped: '2025-01-01' })]), ['Stoppital'])
check('deleted means deleted', names([row('1', '2026-12-01', { brandName: 'Ghostazole' }, { deleted_at: '2026-12-02' })]), [])
check('two copies of one medicine: the newest EDIT wins, not the newest day', medicationsForReport([
  row('1', '2026-08-29', { brandName: 'Examplol', dose: '20 mg' }, { updated_at: '2026-12-26' }),
  row('1', '2026-10-01', { brandName: 'Examplol', dose: '10 mg' }, { updated_at: '2026-10-01' }),
]).map(m => m.dose), ['20 mg'])
check('the same line twice prints once', names([row('1', '2026-01-01', { brandName: 'Twinafil', dose: '5 mg', active: true }), row('2', '2026-01-02', { brandName: 'twinafil', dose: '5 mg', active: true })]).length, 1)
check('two doses of one medicine are two lines', names([row('1', '2026-01-01', { brandName: 'Twinafil', dose: '5 mg' }), row('2', '2026-01-02', { brandName: 'Twinafil', dose: '10 mg' })]).length, 2)
check('saved as text', names([row('1', '2026-01-01', JSON.stringify({ brandName: 'Textamine' }))]), ['Textamine'])
check('one broken row never costs the whole list', names([row('1', '2026-01-01', '{oops'), row('2', '2026-01-01', { brandName: 'Finexin' })]), ['Finexin'])
check('the daily ticks are not medicines', medicationsForReport([{ date: '2026-12-26', subcategory: 'medication-adherence', content: {} }]), [])

console.log('\n🖨️ and the print screen really asks for all of them')
const modal = readFileSync('app/settings/print-export-modal.tsx', 'utf8')
check('it hands over the whole tracker shelf', /everyTrackerRow = \(\(await getAllCategoryData\(CATEGORIES\.TRACKER\)\) \|\| \[\]\)\.filter\(notDeleted\)\s+const medications = medicationsForReport\(everyTrackerRow\)/.test(modal), true)

console.log('\n📅 no start date given = none written down')
const bridge = readFileSync('lib/mcp-bridge.ts', 'utf8')
check('the AI door never uses the day it was added', /dateStarted: typeof fields\.dateStarted === 'string' && fields\.dateStarted \? fields\.dateStarted : undefined,/.test(bridge), true)

console.log(failed ? `\n❌ ${failed} failed` : '\n✅ report-medications: all good')
process.exit(failed ? 1 : 0)
