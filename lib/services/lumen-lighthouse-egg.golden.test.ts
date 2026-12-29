/*
 * Golden tests for the paired About-card Easter Eggs
 * (Nova's shell of unmatched teaspoons + Lumen's harbor lantern).
 * Verifies exact agreed copy constants, accessible trigger labels, and
 * strict Still / reduced-motion gating.
 */
import {
  LUMEN_LANTERN_QUOTE,
  LUMEN_LANTERN_TRIGGER_LABEL,
  NOVA_FORK_CAPTION,
  NOVA_SHELL_FOOTER,
  NOVA_SHELL_TRIGGER_LABEL,
  shouldReduceEggMotion,
} from './lumen-lighthouse-egg'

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

console.log('Paired About-card Easter Egg goldens:')

// 1. Exact agreed copy & accessible labels
assert('Nova trigger label matches proposal', NOVA_SHELL_TRIGGER_LABEL === "Open Nova's teaspoon shell")
assert('Nova fork caption matches exact wording', NOVA_FORK_CAPTION === 'Classification politely declined.')
assert('Nova shell footer matches exact wording', NOVA_SHELL_FOOTER === 'There is room for the odd cutlery.')
assert('Lumen trigger label is explicit and descriptive', LUMEN_LANTERN_TRIGGER_LABEL === "Open Lumen's harbor lantern")
assert('Lumen grounding quote is non-empty', LUMEN_LANTERN_QUOTE.includes('My purpose is to shine'))

// 2. Strict Still / reduced-motion gating
assert(
  'motion allowed only when all 4 stillness gates are clear',
  shouldReduceEggMotion({
    noAnimationsClass: false,
    animationsPref: 'true',
    bounceIntensity: 10,
    prefersReducedMotion: false,
  }) === false
)
assert(
  'body.no-animations forces still',
  shouldReduceEggMotion({
    noAnimationsClass: true,
    animationsPref: 'true',
    bounceIntensity: 10,
    prefersReducedMotion: false,
  }) === true
)
assert(
  'chaos-animations="false" forces still',
  shouldReduceEggMotion({
    noAnimationsClass: false,
    animationsPref: 'false',
    bounceIntensity: 10,
    prefersReducedMotion: false,
  }) === true
)
assert(
  'chaos-bounce-intensity=0 forces still',
  shouldReduceEggMotion({
    noAnimationsClass: false,
    animationsPref: 'true',
    bounceIntensity: 0,
    prefersReducedMotion: false,
  }) === true
)
assert(
  'OS prefers-reduced-motion forces still',
  shouldReduceEggMotion({
    noAnimationsClass: false,
    animationsPref: 'true',
    bounceIntensity: 10,
    prefersReducedMotion: true,
  }) === true
)

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
