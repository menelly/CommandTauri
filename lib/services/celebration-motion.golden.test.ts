/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6) · the rules are Nova's
 *
 * 🦄 Every switch that means "hold still" really stops the confetti, whichever engine draws it.
 * Run: npm test
 */
import { readFileSync } from 'fs'
import { execSync } from 'child_process'
const store = new Map<string, string>(), classes = new Set<string>()
let deviceHoldsStill = false
;(globalThis as any).window = globalThis
;(globalThis as any).matchMedia = () => ({ matches: deviceHoldsStill })
;(globalThis as any).document = { body: { classList: { contains: (c: string) => classes.has(c) } } }
;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } }
import { celebrationMayMove } from '../celebration-motion'

let failed = 0
const check = (name: string, ok: boolean) => { if (!ok) failed++; console.log(`  ${ok ? '✅' : '❌'} ${name}`) }
const when = (setup: () => void) => { store.clear(); classes.clear(); deviceHoldsStill = false; store.set('chaos-celebration-emoji', '🦄'); setup(); return celebrationMayMove() }

console.log('\n🦄 may the confetti fly?')
check('nothing set: yes', when(() => {}))
check('an ordinary theme: yes', when(() => classes.add('theme-calm')))
check('Confetti Off: no', !when(() => store.set('chaos-confetti-level', 'none')))
check("Nova's Lavender Sky: no, unicorns or not", !when(() => classes.add('theme-nova')))
check('animations switched off: no', !when(() => store.set('chaos-animations', 'false')))
check('the page is set to hold still: no', !when(() => classes.add('no-animations')))
check('bounce at zero: no', !when(() => store.set('chaos-bounce-intensity', '0')))
check('the device asks for reduced motion: no', !when(() => { deviceHoldsStill = true }))

// 🐧 "Still boxes, flying penguins" (Ren, 2027-01-01): one clear yes, and only for the confetti.
const wantsIt = () => store.set('chaos-confetti-when-still', 'true')
check('still page + "confetti anyway": yes', when(() => { wantsIt(); classes.add('no-animations'); store.set('chaos-animations', 'false'); store.set('chaos-bounce-intensity', '0') }))
check('reduced-motion device + "confetti anyway": yes', when(() => { wantsIt(); deviceHoldsStill = true }))
check('"confetti anyway" never beats Confetti Off', !when(() => { wantsIt(); store.set('chaos-confetti-level', 'none') }))
check("\"confetti anyway\" never beats Nova's room", !when(() => { wantsIt(); classes.add('theme-nova') }))
check('switched back off, still means still again', !when(() => { store.set('chaos-confetti-when-still', 'false'); classes.add('no-animations') }))
// The "no animations" style rule blanks every CSS animation, so the emojis have to be flown another way,
// or they'd sit there invisible while the paper fell.
const sparkle = readFileSync('lib/sparkle-celebration.ts', 'utf8')
check('the emojis do not depend on a CSS animation', sparkle.includes('el.animate(') && !sparkle.includes('@keyframes'))

// Both engines have to ask, before they draw anything.
const firstLines = (file: string, start: string) => { const s = readFileSync(file, 'utf8'); return s.slice(s.indexOf(start), s.indexOf(start) + 400) }
check('the sparkle engine asks first', firstLines('lib/sparkle-celebration.ts', 'export function fireSparkleCelebration').includes('if (!celebrationMayMove()) return'))
check('the drawn-shapes engine asks first', firstLines('lib/particle-physics-engine.ts', '  celebrate(config').includes('!celebrationMayMove()) return'))
// 🎯 The home page once had a third cannon of its own that asked nobody. Only the shared file may load one.
const cannons = execSync('git grep -lE "(from|import\\(|require\\() ?.canvas-confetti"', { encoding: 'utf8' }).split('\n').filter(f => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'))
check('there is one confetti cannon in the whole app', cannons.length === 1 && cannons[0] === 'lib/sparkle-celebration.ts')
check('a unicorn is on the list', /AVAILABLE_EMOJIS = \[[^\]]*🦄/.test(readFileSync('lib/sparkle-celebration.ts', 'utf8')))
process.exit(failed ? 1 : 0)
