/*
 * run-goldens.mjs — runs every framework-free golden suite in lib/services.
 *
 * Each *.golden.test.ts is a standalone script: it imports its target module,
 * runs check() assertions, prints PASS/FAIL, and process.exit(1)s on any
 * failure. We compile them all with tsc (commonjs) into .tmp-goldens, run each
 * with node, and exit non-zero if any suite fails. This is what `npm test`
 * (and CI) invoke — no test framework, no config, just the goldens.
 */

import { execFile, execSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const DIR = 'lib/services'
const OUT = '.tmp-goldens'

const goldens = readdirSync(DIR)
  .filter(f => f.endsWith('.golden.test.ts'))
  .sort()
  .map(f => join(DIR, f).replace(/\\/g, '/'))

if (goldens.length === 0) {
  console.error('No *.golden.test.ts suites found in', DIR)
  process.exit(1)
}

console.log(`\nCompiling ${goldens.length} golden suite(s)...\n`)
try {
  execSync(
    `npx tsc --module commonjs --target es2020 --esModuleInterop --skipLibCheck ` +
    `--moduleResolution node --rootDir . --outDir ${OUT} ${goldens.join(' ')}`,
    { stdio: 'inherit' }
  )
} catch {
  console.error('\nGolden compile failed.')
  process.exit(1)
}

// A few at a time: each suite is its own program with its own pretend browser, so they can't
// disturb each other. Each one's output is printed in one piece when it finishes.
let failed = 0
const waiting = [...goldens]
const runNext = async () => {
  for (let g; (g = waiting.shift()); ) {
    const js = `${OUT}/${g.replace(/\.ts$/, '.js')}`
    await new Promise(done => execFile(process.execPath, [js], { maxBuffer: 64 * 1024 * 1024 }, (error, out, err) => {
      process.stdout.write(out + err)
      if (error) { failed++; console.error(`✗ suite failed: ${g}`) }
      done()
    }))
  }
}
await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, runNext))

try { rmSync(OUT, { recursive: true, force: true }) } catch { /* best-effort cleanup */ }

console.log(`\n${'='.repeat(46)}`)
console.log(failed === 0 ? `✅ All ${goldens.length} golden suites passed.` : `❌ ${failed} of ${goldens.length} golden suites FAILED.`)
console.log(`${'='.repeat(46)}\n`)
process.exit(failed === 0 ? 0 : 1)
