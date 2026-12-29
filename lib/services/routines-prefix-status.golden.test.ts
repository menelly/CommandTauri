/*
 * Golden tests verifying that the 9 per-entry trackers unlocked in
 * lib/routines/trackable-registry.ts report live "logged today ✓" status via
 * subcategoryPrefix without false positives.
 */
import { getTrackable } from '../routines/trackable-registry'
import { buildLastLoggedMap, computeTrackerStatus } from '../routines/routine-status'
import type { DailyDataRecord } from '../database/dexie-db'

let passed = 0
let failed = 0

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  ✅ ${name}`)
  } else {
    failed++
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('Routines subcategoryPrefix unlock goldens:')

const EXPECTED_PREFIXES: Array<[string, string]> = [
  ['self-care', 'selfcare-'],
  ['thyroid', 'thyroid-'],
  ['adrenal', 'adrenal-'],
  ['gu', 'gu-'],
  ['ent', 'ent-'],
  ['postpartum', 'postpartum-'],
  ['lines-tubes', 'lines-tubes-'],
  ['movement', 'movement-'],
  ['sensory', 'sensory-'],
]

for (const [id, prefix] of EXPECTED_PREFIXES) {
  const t = getTrackable(id)
  assert(`${id} is registered and status-supported`, Boolean(t) && !t?.statusUnsupported, JSON.stringify(t))
  assert(`${id} declares subcategoryPrefix="${prefix}"`, t?.subcategoryPrefix === prefix, `got ${t?.subcategoryPrefix}`)
  assert(`${id} keeps copyUnsupported=true`, t?.copyUnsupported === true)

  const record: DailyDataRecord = {
    date: '2026-12-29',
    category: 'tracker',
    subcategory: `${prefix}1735480000000`,
    content: { id: '1735480000000', timestamp: '2026-12-29T09:00:00.000Z' },
    metadata: { created_at: '2026-12-29T09:00:00.000Z', updated_at: '2026-12-29T09:00:00.000Z' },
  }
  const hit = computeTrackerStatus([record], t!.subcategory, t!.subcategoryPrefix)
  assert(`${id} detects loggedToday=true on matching prefix record`, hit.loggedToday === true)

  const miss = computeTrackerStatus([record], 'unrelated', 'unrelated-')
  assert(`${id} does not cross-match unrelated prefix`, miss.loggedToday === false)
}

// Tombstone (soft-delete) guard: thyroid/adrenal/gu/ent/postpartum/lines-tubes
// delete by setting metadata.deleted_at while leaving content intact.
const thyroid = getTrackable('thyroid')!
const deletedThyroid: DailyDataRecord = {
  date: '2026-12-29',
  category: 'tracker',
  subcategory: 'thyroid-1735480000001',
  content: { id: '1735480000001', timestamp: '2026-12-29T09:15:00.000Z', dose: '50mcg' },
  metadata: {
    created_at: '2026-12-29T09:15:00.000Z',
    updated_at: '2026-12-29T09:20:00.000Z',
    deleted_at: '2026-12-29T09:20:00.000Z',
  },
}
const deletedStatus = computeTrackerStatus([deletedThyroid], thyroid.subcategory, thyroid.subcategoryPrefix)
assert('deleted thyroid row (with content still present) is NOT loggedToday', deletedStatus.loggedToday === false)

const deletedLastMap = buildLastLoggedMap([deletedThyroid], [thyroid])
assert('buildLastLoggedMap skips deleted thyroid row (returns null)', deletedLastMap.thyroid === null)

const liveThyroid: DailyDataRecord = {
  date: '2026-12-29',
  category: 'tracker',
  subcategory: 'thyroid-1735480000002',
  content: { id: '1735480000002', timestamp: '2026-12-29T08:00:00.000Z', dose: '50mcg' },
  metadata: {
    created_at: '2026-12-29T08:00:00.000Z',
    updated_at: '2026-12-29T08:00:00.000Z',
  },
}
const mixedLastMap = buildLastLoggedMap([deletedThyroid, liveThyroid], [thyroid])
assert(
  'buildLastLoggedMap uses older live row instead of newer deleted row',
  mixedLastMap.thyroid === Date.parse('2026-12-29T08:00:00.000Z'),
  `got ${mixedLastMap.thyroid}`
)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
