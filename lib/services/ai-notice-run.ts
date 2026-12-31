/**
 * 🔔 One notice for a whole run of AI changes.
 *
 * Every change an AI makes shows the person a notice. That promise stays. But an AI putting in 46 old lab reports
 * slid 46 pop-ups onto the screen, one after another, and repeated motion can hurt somebody. (Poctobot asked before
 * she did it. That question is why this file exists.) So:
 *
 *   - the first change shows its own notice, as always;
 *   - changes that follow within two minutes are counted in ONE notice that holds still, with an Undo for the last one and
 *     an Undo for all of them (one wrong number shouldn't cost somebody the other 45);
 *   - if the person closes it, it stays closed while the AI works, and one last notice says how it came out.
 */
/** What the caller needs to tell the user something happened. */
export interface McpWriteNotice {
  date: string
  subcategory: string
  /** 'added' (chaos_add_entry) or 'edited' (chaos_update_entry). Missing = added, for older callers. */
  action?: 'added' | 'edited'
  /** For an edit: which fields changed, so the notice can say. */
  fields?: string[]
  /** Optional plain-English summary for the toast (e.g. "Examplol: dose 10 mg → 15 mg"). */
  summary?: string
  /** Optional one-click undo handler for the toast. */
  undo?: () => Promise<void>
}

export const RUN_GAP_MS = 2 * 60 * 1000
const ONE_NOTICE_MS = 10000

export interface NoticeView {
  title: string
  description: string
  duration: number
  /** Empty when nothing in the run can be undone. */
  undos: { label: string; run: () => Promise<string> }[]
}

/** The screen, as this file needs it: show one, change the words on it, and is it still up? */
export interface NoticeScreen {
  show: (view: NoticeView) => { update: (view: NoticeView) => void; isUp: () => boolean }
  later: (fn: () => void, ms: number) => () => void
}

function single(n: McpWriteNotice): Pick<NoticeView, 'title' | 'description'> {
  return n.action === 'edited'
    ? { title: '🤖 Your AI edited an entry', description: n.summary || `${n.subcategory} · ${n.date}: changed ${(n.fields || []).join(', ') || 'a field'} (via AI Access). It's marked as AI-edited, and the old values are kept on the entry.` }
    : { title: '🤖 Your AI added an entry', description: n.summary || `${n.subcategory} · ${n.date} (via AI Access). It's marked as AI-added.` }
}

export function startNoticeRuns(screen: NoticeScreen) {
  let run: McpWriteNotice[] = []
  let shown: ReturnType<NoticeScreen['show']> | null = null
  let unseen = 0
  let cancelEnd = () => {}

  const forget = () => { cancelEnd(); cancelEnd = () => {}; run = []; shown = null; unseen = 0 }

  /** Newest first, so an edit to something added in this run comes off before the thing itself does. */
  const undoAll = (these: McpWriteNotice[]) => async () => {
    if (run === these) forget() // anything the AI does from here on is a new run
    let undone = 0
    const problems = new Set<string>()
    for (const n of [...these].reverse()) {
      if (!n.undo) continue
      try { await n.undo(); undone++ } catch (err) { problems.add(err instanceof Error ? err.message : String(err)) }
    }
    const left = these.length - undone
    if (undone === 0) throw new Error([...problems].join(' ') || 'Nothing was undone.')
    if (left > 0) throw new Error(`${undone} of ${these.length} changes undone. ${left} still there. ${[...problems].join(' ')}`.trim())
    return these.length === 1 ? 'Reverted the AI change.' : `Reverted all ${these.length} AI changes.`
  }

  const undoLast = (last: McpWriteNotice, these: McpWriteNotice[]) => async () => {
    await last.undo!()
    const at = these.indexOf(last)
    if (at >= 0) these.splice(at, 1)
    if (run === these && these.length === 0) forget()
    return `Took back the last one: ${single(last).description}`
  }

  const view = (finished: boolean): NoticeView => {
    const n = run.length
    const canUndo = run.filter(x => x.undo).length
    const all = { label: n === 1 ? 'Undo' : canUndo === n ? `Undo all ${n}` : `Undo ${canUndo} of ${n}`, run: undoAll(run) }
    if (n === 1) return { ...single(run[0]), duration: canUndo ? ONE_NOTICE_MS : 6000, undos: canUndo ? [all] : [] }
    const last = run[n - 1]
    const undos = [...(last.undo ? [{ label: 'Undo last', run: undoLast(last, run) }] : []), ...(canUndo ? [all] : [])]
    const edited = run.filter(x => x.action === 'edited').length
    const parts = [n - edited ? `${n - edited} added` : '', edited ? `${edited} edited` : ''].filter(Boolean).join(', ')
    return {
      title: finished ? `🤖 Your AI made ${n} changes` : `🤖 Your AI is working: ${n} changes so far`,
      description: `${parts}. All of them are marked as AI's. Latest: ${single(last).description}`,
      // A new number each time restarts the clock, so the notice holds still until the run is over.
      duration: finished ? ONE_NOTICE_MS + n : RUN_GAP_MS + 5000 + n,
      undos,
    }
  }

  return {
    tell(notice: McpWriteNotice) {
      run.push(notice)
      if (run.length === 1) shown = screen.show(view(false))
      else if (shown?.isUp()) shown.update(view(false))
      else if (run.length === 2) shown = screen.show(view(false)) // the first one left by itself, so this is the one that stays
      else unseen++
      cancelEnd()
      cancelEnd = screen.later(() => {
        if (run.length > 1 || unseen > 0) {
          if (shown?.isUp()) shown.update(view(true))
          else if (unseen > 0) screen.show(view(true))
        }
        forget()
      }, RUN_GAP_MS)
    },
    stop: forget,
  }
}
