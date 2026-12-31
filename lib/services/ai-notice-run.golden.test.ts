/** 🔔 46 reports from an AI must not be 46 pop-ups sliding onto somebody's screen. */
import { startNoticeRuns, RUN_GAP_MS, type NoticeView } from './ai-notice-run'

let failed = 0
const check = (what: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failed++
  console.log(`${ok ? '✓' : '✗'} ${what}${ok ? '' : `\n    got  ${JSON.stringify(got)}\n    want ${JSON.stringify(want)}`}`)
}

function pretend() {
  const slides: NoticeView[] = []
  let words: NoticeView | null = null, up = false, end: (() => void) | null = null, endMs = 0
  const runs = startNoticeRuns({
    show: v => { slides.push(v); words = v; up = true; const mine = v; void mine; return { update: x => { words = x }, isUp: () => up } },
    later: (fn, ms) => { end = fn; endMs = ms; return () => { end = null } },
  })
  return { runs, slides, says: () => words!, close: () => { up = false }, quiet: () => { const f = end; end = null; f?.() }, waits: () => endMs }
}
const undone: string[] = []
const add = (id: string) => ({ date: '2020-01-01', subcategory: 'lab-results', action: 'added' as const, summary: `Example ${id}.`, undo: async () => { undone.push(id) } })

async function main() {
  const one = pretend()
  one.runs.tell(add('a'))
  check('one change says what it always said', [one.says().title, one.says().description, one.says().undos.map(u => u.label)], ['🤖 Your AI added an entry', 'Example a.', ['Undo']])
  one.quiet()
  one.runs.tell(add('b'))
  check('a change after the quiet gets its own notice', [one.slides.length, one.says().description], [2, 'Example b.'])

  const many = pretend()
  for (let i = 1; i <= 46; i++) many.runs.tell(add(`r${i}`))
  check('46 reports are ONE pop-up', many.slides.length, 1)
  check('it counts, and names the newest', [many.says().title, many.says().description.endsWith('Latest: Example r46.')], ['🤖 Your AI is working: 46 changes so far', true])
  check('it outlasts the wait, so it holds still between changes', many.says().duration > RUN_GAP_MS && many.waits() === RUN_GAP_MS, true)
  many.quiet()
  check('at the end it says so in the same place', [many.slides.length, many.says().title, many.says().undos.map(u => u.label)], [1, '🤖 Your AI made 46 changes', ['Undo last', 'Undo all 46']])
  undone.length = 0
  check('one Undo takes back all of them', await many.says().undos.at(-1)!.run(), 'Reverted all 46 AI changes.')
  check('newest first', [undone.length, undone[0], undone[45]], [46, 'r46', 'r1'])

  const oops = pretend()
  oops.runs.tell(add('a')); oops.runs.tell(add('b')); oops.runs.tell(add('wrong'))
  undone.length = 0
  check('one wrong one can go by itself', [await oops.says().undos[0].run(), undone.join()], ['Took back the last one: Example wrong.', 'wrong'])
  oops.close(); oops.runs.tell(add('d')); oops.quiet()
  undone.length = 0
  await oops.says().undos.at(-1)!.run()
  check('and "all" afterwards means the ones still there', [oops.says().title, undone.join()], ['🤖 Your AI made 3 changes', 'd,b,a'])

  const slow = pretend()
  slow.runs.tell(add('a')); slow.close()
  for (let i = 0; i < 10; i++) slow.runs.tell(add(`s${i}`))
  check('slow changes: the second pop-up stays, and there is no third', slow.slides.length, 2)

  const closed = pretend()
  closed.runs.tell(add('a')); closed.runs.tell(add('b')); closed.close()
  for (let i = 0; i < 10; i++) closed.runs.tell(add(`c${i}`))
  check('closed by the person: it stays closed while the AI works', closed.slides.length, 1)
  closed.quiet()
  check('then one last notice counts everything', [closed.slides.length, closed.says().title], [2, '🤖 Your AI made 12 changes'])

  const seen = pretend()
  seen.runs.tell(add('a')); seen.runs.tell(add('b')); seen.close(); seen.quiet()
  check('closed with nothing new since: nothing pops up', seen.slides.length, 1)

  const mixed = pretend()
  mixed.runs.tell(add('a')); mixed.runs.tell({ date: '2020-01-01', subcategory: 'pain', action: 'edited', fields: ['notes'] })
  check('the button only promises what it can undo', [mixed.says().undos.map(u => u.label), mixed.says().description.startsWith('1 added, 1 edited.')], [['Undo 1 of 2'], true])
  check('and says what is still there', await mixed.says().undos.at(-1)!.run().catch((e: Error) => e.message), '1 of 2 changes undone. 1 still there.')

  const during = pretend()
  during.runs.tell(add('a')); during.runs.tell(add('b'))
  await during.says().undos.at(-1)!.run()
  undone.length = 0
  during.runs.tell(add('new'))
  await during.says().undos.at(-1)!.run()
  check('after an Undo, a new change is a new run', undone, ['new'])

  if (failed) { console.error(`${failed} failed`); process.exit(1) }
  console.log('all good')
}
void main()
