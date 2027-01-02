/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔘 install-android-widget.mjs: puts the home screen buttons into the Android project.
 *
 * `src-tauri/gen/` isn't in git, so the real button code lives in src-tauri/android-widget and is
 * copied over before every build (`prebuild` in package.json). It clears out its own old files first,
 * then reads every copy back. src-tauri/build.rs checks again, so a build can't go ahead without them.
 *
 * No Android project on this machine (Windows, web, demo)? Nothing to do, and that's fine.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FROM = join('src-tauri', 'android-widget')
const APP = join('src-tauri', 'gen', 'android', 'app')
const MAIN = join(APP, 'src', 'main')
const WIDGET_CODE = join('com', 'chaoscascade', 'command', 'widget')

// The manifest is in git by itself, so the real sign of an Android project is its build file.
if (!existsSync(join(APP, 'build.gradle.kts'))) process.exit(0)

const fail = why => { console.error(`🚨 install-android-widget: ${why}`); process.exit(1) }
const filesIn = dir => readdirSync(dir, { withFileTypes: true }).flatMap(f =>
  f.isDirectory() ? filesIn(join(dir, f.name)) : [join(dir, f.name)])

// 1. Our own old copies go first, so a file we renamed or deleted can't linger.
rmSync(join(MAIN, 'java', WIDGET_CODE), { recursive: true, force: true })
rmSync(join(APP, 'src', 'test', 'java', WIDGET_CODE), { recursive: true, force: true })
if (existsSync(join(MAIN, 'res'))) {
  for (const old of filesIn(join(MAIN, 'res'))) if (/[\\/]hb_[^\\/]*$/.test(old)) rmSync(old)
}

// 2. Copy.
const jobs = [
  ...filesIn(join(FROM, 'java')).map(f => [f, join(MAIN, f.slice(FROM.length + 1))]),
  ...filesIn(join(FROM, 'res')).map(f => [f, join(MAIN, f.slice(FROM.length + 1))]),
  ...filesIn(join(FROM, 'test')).map(f => [f, join(APP, 'src', 'test', 'java', f.slice(join(FROM, 'test').length + 1))]),
  [join('public', 'familiars', 'unicorn.png'), join(MAIN, 'res', 'drawable-nodpi', 'hb_unicorn.png')],
]
for (const [from, to] of jobs) { mkdirSync(dirname(to), { recursive: true }); cpSync(from, to) }

// 3. Read it all back, and make sure the manifest knows the parts and keeps them switched off.
for (const [from, to] of jobs) {
  if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) fail(`${to} didn't copy.`)
}
const manifest = readFileSync(join(MAIN, 'AndroidManifest.xml'), 'utf8')
for (const part of ['SmallButtons', 'WideButtons', 'LargeButtons', 'ButtonsReceiver']) {
  const tag = manifest.match(new RegExp(`<receiver[^>]*"\\.widget\\.${part}"[^>]*>`))?.[0]
  if (!tag) fail(`AndroidManifest.xml has no ${part}. Restore it from git.`)
  if (!/enabled="false"/.test(tag) || !/exported="false"/.test(tag)) fail(`${part} must be enabled="false" and exported="false" in AndroidManifest.xml.`)
}
const pencil = manifest.match(/<activity[^>]*"\.widget\.SettingsDoor"[^>]*>/)?.[0]
if (!pencil || !/enabled="false"/.test(pencil)) fail('AndroidManifest.xml needs SettingsDoor, switched off (enabled="false"). Restore it from git.')
console.log(`✅ install-android-widget: ${jobs.length} files in place, all parts switched off until asked for.`)
