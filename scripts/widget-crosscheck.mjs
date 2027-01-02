/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📮📬 widget-crosscheck.mjs: does the app really open what the home screen buttons seal?
 *
 * 1. makes a brand-new key pair   2. the REAL TapSealer.kt seals made-up taps with it
 *    and the REAL Glass.kt darkens some colours
 * 3. saves them for lib/services/home-buttons.golden.test.ts, which opens them with the app's own code.
 * Run it whenever TapSealer.kt changes, then `npm test`. Needs an Android project (src-tauri/gen/android).
 */
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SEALER = 'src-tauri/android-widget/java/com/chaoscascade/command/widget/TapSealer.kt'
const android = resolve('src-tauri/gen/android')
if (!existsSync(join(android, 'gradlew'))) { console.error('🚨 No Android project here, so this could NOT check anything.'); process.exit(1) }

execFileSync(process.execPath, ['scripts/install-android-widget.mjs'], { stdio: 'inherit' })
const dir = mkdtempSync(join(tmpdir(), 'widget-crosscheck-'))
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
writeFileSync(join(dir, 'key'), publicKey.export({ type: 'spki', format: 'der' }))

// 🪟 and some colours for Glass.kt: theme colours, both Taupes, and the awkward ones (black, white, grey, yellow)
const colours = ['ff1565c0', 'ffbbdefb', 'ffffffff', 'ff000000', 'ff808080', 'ffffff00', 'ffcbb4ff', 'ff33243f', 'ff171221',
  'ff5d564b', 'ffdbd4c7', 'ffe2c49c', 'ff3a2c1f', 'ff00ff66', 'ffff69b4']
writeFileSync(join(dir, 'colours'), colours.join('\n'))

const windows = process.platform === 'win32'
execFileSync(windows ? 'gradlew.bat' : './gradlew',
  ['--project-dir', android, ':app:testUniversalDebugUnitTest', '--rerun', '--tests', '*command.widget.*', '-x', 'rustBuildUniversalDebug'],
  { cwd: android, stdio: 'inherit', shell: windows, env: { ...process.env, WIDGET_CROSSCHECK_DIR: dir } })

const read = name => {
  if (!existsSync(join(dir, name))) { console.error(`🚨 Kotlin didn't seal ${name}. Not a pass.`); process.exit(1) }
  return readFileSync(join(dir, name)).toString('base64')
}
writeFileSync('lib/widget/kotlin-sealed.fixture.json', JSON.stringify({
  about: 'Made by scripts/widget-crosscheck.mjs. Every value is made up; this key has never opened anything real.',
  sealedBy: createHash('sha256').update(readFileSync(SEALER, 'utf8').replace(/\r\n/g, '\n')).digest('hex'),
  box: '0123456789abcdef01234567',
  madeUpOpeningKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  glassBy: createHash('sha256').update(readFileSync(SEALER.replace('TapSealer', 'Glass'), 'utf8').replace(/\r\n/g, '\n')).digest('hex'),
  glass: Buffer.from(read('glass'), 'base64').toString('utf8').split('\n'),
  check: read('check.tap'),
  numbers: read('numbers.tap'),
  change: read('change.tap'),
}, null, 2) + '\n')
rmSync(dir, { recursive: true, force: true })
console.log('✅ Sealed by Kotlin. Now run `npm test` to open them with the app code.')
