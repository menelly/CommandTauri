/*
 * verify-pin-leak-real-browser.mjs  (CHA-838)
 *
 * The golden suite (lib/services/pin-leak.golden.test.ts) runs against a PRETEND
 * database in node. This script is the second opinion: it takes the app's real
 * compiled login-time code (database naming + the legacy migration) and runs it
 * inside a real headless Chromium, with real IndexedDB, real localStorage and real
 * WebCrypto. No pretend database, no encryption stand-in.
 *
 * It checks the same promises: no database or storage key is named after the PIN,
 * an existing PIN-named database is retired, and nobody's data is lost on the way.
 * Headless: nothing appears or moves on screen. Every PIN and record is made up.
 * It creates and deletes its own databases inside a throwaway browser profile.
 *
 * Run (needs a Playwright Chromium; pass its path if `npx playwright install` wasn't run):
 *   node scripts/verify-pin-leak-real-browser.mjs [path/to/chrome-headless-shell]
 *
 * Not part of `npm test` (CI has no browser installed).
 */
import { chromium } from 'playwright'
import { readFileSync, rmSync } from 'node:fs'
import { execSync } from 'node:child_process'

const OUT = '.tmp-pin-leak-real'
try {
  execSync(
    'npx tsc --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node ' +
    `--rootDir . --outDir ${OUT} lib/database/migrate-to-encrypted.ts lib/prefs.ts`,
    { stdio: 'inherit' }
  )
} catch { console.error('Compile failed.'); process.exit(1) }
const out = `${OUT}/lib/`
const files = ['database/session-crypto', 'profile-key', 'prefs', 'database/dexie-db', 'database/migrate-to-encrypted']
const sources = Object.fromEntries(files.map(f => [f, readFileSync(out + f + '.js', 'utf8')]))
const dexieSrc = readFileSync('node_modules/dexie/dist/dexie.js', 'utf8')
const browser = await chromium.launch({ headless: true, ...(process.argv[2] ? { executablePath: process.argv[2] } : {}) })
const page = await browser.newPage()
await page.route('https://probe.test/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>p</title>' }))
await page.goto('https://probe.test/')
await page.addScriptTag({ content: dexieSrc })
const result = await page.evaluate(async (sources) => {
  // tiny CommonJS loader for the five compiled files
  const cache = {}
  const norm = (from, req) => { if (req === 'dexie') return 'dexie'; const parts = (from.split('/').slice(0, -1).join('/') + '/' + req).split('/'); const o = []; for (const p of parts) { if (p === '..') o.pop(); else if (p && p !== '.') o.push(p) } return o.join('/') }
  const load = (id) => { if (id === 'dexie') return { __esModule: true, default: window.Dexie, Dexie: window.Dexie }; if (cache[id]) return cache[id].exports; const m = cache[id] = { exports: {} }; new Function('module', 'exports', 'require', sources[id])(m, m.exports, (r) => load(norm(id, r))); return m.exports }
  const sc = load('database/session-crypto'), d = load('database/dexie-db'), mig = load('database/migrate-to-encrypted'), prefs = load('prefs')
  const quiet = ['log', 'warn', 'error'].map(k => [k, console[k]]); const logged = []
  for (const [k] of quiet) console[k] = (...a) => logged.push(a.map(x => x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x)).join(' '))
  const SCHEMA = { daily_data: '++id, date, [date+category], [date+category+subcategory], category, subcategory, *tags, metadata.created_at', user_tags: '++id, tag_name, *category_restrictions, is_hidden, created_at', image_blobs: '++id, blob_key, mime_type, size, created_at, *linked_records', pattern_snapshots: '++id, run_at, window_days, is_auto' }
  const row = (date, sub, content) => ({ date, category: 'tracker', subcategory: sub, content, tags: [], metadata: { created_at: 'x', updated_at: 'x' } })
  const names = async () => (await indexedDB.databases()).map(x => x.name)
  const holding = async (pin) => (await names()).filter(n => n.includes(pin)).length
  const legacy = async (pin, rows, tags = []) => { const l = new Dexie('ChaosCommand_' + pin); l.version(2).stores(SCHEMA); await l.open(); if (rows.length) await l.table('daily_data').bulkAdd(rows); if (tags.length) await l.table('user_tags').bulkAdd(tags); l.close() }
  const unlock = async (pin) => { const ns = await sc.deriveSession(pin); prefs.migrateProfileKeys(pin, ns); let m = null, err = null; try { m = await mig.migratePlaintextProfileIfNeeded(pin) } catch (e) { err = String(e) } await d.initializeDatabase(); return { ns, m, err } }
  const lock = () => { d.closeDB(); sc.clearSessionKey(); sc.clearNamespacePointer() }
  const checks = []; const check = (name, ok, detail = '') => checks.push([name, !!ok, ok ? '' : detail])
  const tag = n => ({ tag_name: n, color: '#000', category_restrictions: [], is_hidden: false, is_system: true, created_at: 'x', updated_at: 'x' })

  { // new profile + the old hook's call
    const PIN = 'zqreal1new'; await unlock(PIN); await d.initializeDatabase(PIN)
    await d.getDB().daily_data.add(row('2026-01-02', 'pain', { level: 3 }))
    check('new profile: no database name contains the PIN', (await holding(PIN)) === 0)
    check('new profile: no localStorage key contains the PIN', Object.keys(localStorage).filter(k => k.includes(PIN)).length === 0)
    check('new profile: encrypted write + read back works', (await d.getDB().daily_data.toArray())[0].content.level === 3)
    lock() }
  { // case A: empty stub
    const PIN = 'zqreal2stub'; await unlock(PIN); await d.getDB().daily_data.bulkAdd([row('2026-01-02', 'pain', { level: 7 }), row('2026-01-03', 'sleep', { h: 6 })]); lock()
    await legacy(PIN, []); const before = await holding(PIN)
    const r = await unlock(PIN); const rows = await d.getDB().daily_data.toArray()
    check('empty stub: existed before login', before === 1)
    check('empty stub: removed at login', (await holding(PIN)) === 0, r.m && r.m.reason)
    check('empty stub: real data intact and readable', rows.length === 2 && rows.some(x => x.content.level === 7), rows.length + ' rows ' + r.err)
    lock() }
  { // case B: legacy data, hashed DB has only builtin tags
    const PIN = 'zqreal3data'; await legacy(PIN, [row('2025-12-30', 'pain', { note: 'legacy entry' }), row('2025-12-31', 'mood', { m: 1 }), row('2026-01-01', 'sleep', { h: 8 })], [tag('NOPE'), tag('I KNOW'), tag('mine')])
    await sc.deriveSession(PIN); await d.initializeDatabase(); lock()
    const r = await unlock(PIN); const rows = await d.getDB().daily_data.toArray(); const tags = (await d.getDB().user_tags.toArray()).map(t => t.tag_name).sort().join(',')
    check('legacy data: moved', r.m && r.m.migrated === true, (r.m && r.m.reason) + ' ' + r.err)
    check('legacy data: all 3 entries open, content intact', rows.length === 3 && rows.some(x => x.content.note === 'legacy entry'), rows.length + ' rows')
    check('legacy data: tags right', tags === 'I KNOW,NOPE,mine', tags)
    check('legacy data: PIN-named database gone', (await holding(PIN)) === 0)
    d.closeDB(); const peek = new Dexie('ChaosCommand_' + r.ns); await peek.open(); const raw = await peek.table('daily_data').toArray(); peek.close()
    check('legacy data: encrypted at rest', raw.length === 3 && raw.every(x => typeof x.content === 'string' && x.content.startsWith('enc:v1:')))
    lock() }
  { // case C: both populated
    const PIN = 'zqreal4both'; await unlock(PIN); await d.getDB().daily_data.add(row('2026-01-02', 'pain', { where: 'current' })); lock()
    await legacy(PIN, [row('2026-01-02', 'pain', { where: 'legacy' }), row('2025-11-11', 'mood', { where: 'legacy' })])
    const r = await unlock(PIN); const cur = await d.getDB().daily_data.toArray()
    check('both: parked, not merged', r.m && r.m.parked === true, (r.m && r.m.reason) + ' ' + r.err)
    check('both: visible data unchanged', cur.length === 1 && cur[0].content.where === 'current')
    check('both: PIN-named database gone', (await holding(PIN)) === 0)
    const p = new d.ChaosCommandCenterDB(d.parkedLegacyNamespace(r.ns)); await p.open(); const pr = await p.daily_data.toArray(); p.close()
    check('both: 2 legacy entries parked and readable', pr.length === 2 && pr.every(x => x.content.where === 'legacy'), pr.length + ' rows')
    await d.deleteProfile(r.ns); check('both: delete-profile removes the parked database too', !(await names()).includes('ChaosCommand_' + d.parkedLegacyNamespace(r.ns)))
    lock() }
  const pins = ['zqreal1new', 'zqreal2stub', 'zqreal3data', 'zqreal4both']
  check('no app log line contains a PIN', logged.filter(l => pins.some(p => l.includes(p))).length === 0)
  const leftover = (await names()).filter(n => pins.some(p => n.includes(p))).length
  for (const n of await names()) await new Promise(res => { const q = indexedDB.deleteDatabase(n); q.onsuccess = q.onerror = q.onblocked = () => res() })
  return { ua: navigator.userAgent, checks, leftover }
}, sources)
let bad = 0
for (const [name, ok, detail] of result.checks) { console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`); if (!ok) bad++ }
console.log(`${result.checks.length - bad} passed, ${bad} failed in ${result.ua.match(/Chrome\/[\d.]+/)?.[0]}`)
await browser.close()
try { rmSync(OUT, { recursive: true, force: true }) } catch { /* best-effort cleanup */ }
process.exit(bad ? 1 : 0)
