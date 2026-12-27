/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.5)
 *
 * 🧪 Golden suite for the tracker-shape SAFETY NET (Step 1 of Lumen's 2026-12-13 plan):
 * every legacy shape a tracker row was ever saved in unpacks to the same list, and the
 * two Doctor-PDF readers that bypassed it (Sleep, Crisis) now go through it.
 * ALL DATA HERE IS FAKE. Run: npm test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isSameEntry, unpackTrackerEntries } from './tracker-entries'

let pass = 0, fail = 0
function check(cond: boolean, label: string) {
  if (cond) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.log(`  ✗ FAIL: ${label}`) }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

console.log('\n🛟 tracker entries safety net')

const a = { glucose: 92, time: '08:00' }
const b = { glucose: 140, time: '13:00' }

// the five shapes from Lumen's audit, each plain and JSON-stringified
check(same(unpackTrackerEntries({ entries: [a, b] }), [a, b]), 'canonical { entries: [...] }')
check(same(unpackTrackerEntries(JSON.stringify({ entries: [a, b] })), [a, b]), 'canonical, stringified')
check(same(unpackTrackerEntries([a, b]), [a, b]), 'bucket A/B: a bare array (diabetes, weather)')
check(same(unpackTrackerEntries(JSON.stringify([a, b])), [a, b]), 'bare array, stringified')
check(same(unpackTrackerEntries(a), [a]), 'bucket C/D: one object (one-per-day or one-row-per-entry)')
check(same(unpackTrackerEntries(JSON.stringify(a)), [a]), 'one object, stringified (sleep, hydration, crisis...)')
check(same(unpackTrackerEntries({ entries: JSON.stringify([a]) }), [a]), 'entries that were themselves stringified')

// nothing there → nothing out, never a crash and never a fake entry
for (const [v, label] of [[null, 'null'], [undefined, 'undefined'], ['', 'empty string'], ['   ', 'blank string'],
  ['not json', 'garbled string'], [{}, 'empty object'], [42, 'a number'], [{ entries: [] }, 'empty entries']] as [unknown, string][]) {
  check(same(unpackTrackerEntries(v), []), `${label} → no entries`)
}
check(same(unpackTrackerEntries([a, null, 'x', 3, b]), [a, b]), 'nulls and non-objects inside a list are dropped')

// 📄 the two Doctor-PDF landmines (Lumen §4.2) read through the shared path now
{
  const pdf = readFileSync(join(process.cwd(), 'lib', 'pdf-report-generator.ts'), 'utf8')
  check(/gatherEntries\(s => s === 'crisis' \|\| s === 'crisis-support' \|\| s\.startsWith\('crisis-'\)\)/.test(pdf),
    'Doctor PDF crisis section accepts "crisis", "crisis-support" and "crisis-<id>"')
  check(!/trackerData\.filter\(r => \(r\.subcategory \|\| ''\)\.startsWith\('sleep'\)\)/.test(pdf) &&
    /const nights: any\[\] = gatherEntries\(/.test(pdf),
    'Doctor PDF sleep section unpacks every shape (no longer one object per row only)')
  check(/unpackTrackerEntries\(/.test(pdf), 'gatherEntries itself uses the shared safety net')
}

{
  // two entries an AI helper added on one day: ids, no times (Lumen, 2026-12-27)
  const a = { id: 'weather-ai-1' }, b = { id: 'weather-ai-2' }
  check([a, b].filter(e => !isSameEntry(e, a)).length === 1, 'deleting one of two entries without a time leaves the other')
  check(isSameEntry({ timestamp: 't1' }, { timestamp: 't1' }) && !isSameEntry({ timestamp: 't1' }, { timestamp: 't2' }), 'old entries without an id still match by their time')
  check(!isSameEntry({ id: 'x', timestamp: 't1' }, { id: 'y', timestamp: 't1' }), 'two ids at the same moment are two entries')
  check(!isSameEntry({}, {}) && !isSameEntry(null, undefined), 'nothing to go on is never a match')
}

console.log(`\n  ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
