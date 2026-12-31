/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6) · the rules are Nova's
 *
 * 🦄 Every switch that means "hold still" really stops the confetti, whichever engine draws it.
 * Run: npm test
 */
import { readFileSync } from 'fs'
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

// Both engines have to ask, before they draw anything.
const firstLines = (file: string, start: string) => { const s = readFileSync(file, 'utf8'); return s.slice(s.indexOf(start), s.indexOf(start) + 400) }
check('the sparkle engine asks first', firstLines('lib/sparkle-celebration.ts', 'export function fireSparkleCelebration').includes('if (!celebrationMayMove()) return'))
check('the drawn-shapes engine asks first', firstLines('lib/particle-physics-engine.ts', '  celebrate(config').includes('!celebrationMayMove()) return'))
check('a unicorn is on the list', /AVAILABLE_EMOJIS = \[[^\]]*🦄/.test(readFileSync('lib/sparkle-celebration.ts', 'utf8')))
process.exit(failed ? 1 : 0)
