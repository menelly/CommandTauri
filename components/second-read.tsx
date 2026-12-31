/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🐙 SECOND READ: what a result might mean, kept beside what the paper says, never mixed into it.
 *
 * Ren, 2026-12-31: "If the population prior isn't correct for the friend I'm helping right now, why should a
 * doctor look twice? What other patterns have I seen?" Your own read comes first. Then your AI's, signed and dated,
 * oldest to newest. Nothing here changes the report.
 */
"use client";
import { useId, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { AiRead } from '@/lib/services/mcp-records'

/** <del> is a real "this was deleted" to a screen reader, not only a line through it. */
const Words = ({ gone, children }: { gone: boolean; children: ReactNode }) => gone ? <del className="block space-y-1 opacity-80">{children}</del> : <>{children}</>

export default function SecondRead({ about, myRead, aiReads, onSaveMine, onCrossOut }: {
  about: string
  myRead?: string
  aiReads?: AiRead[]
  /** Must throw if it didn't save, so the words stay in the box. */
  onSaveMine: (text: string) => Promise<void>
  /** The person takes back something an AI said about them. Must throw if it didn't save. */
  onCrossOut: (at: string) => Promise<void>
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState('')
  const reads = Array.isArray(aiReads) ? aiReads : []

  const save = async () => {
    if (draft === null || saving) return
    setSaving(true); setProblem('')
    try { await onSaveMine(draft.trim()); setDraft(null) }
    catch { setProblem("That didn't save. Your words are still here, so you can try again.") }
    finally { setSaving(false) }
  }

  const crossOut = async (at: string) => {
    if (saving) return
    setSaving(true); setProblem('')
    try { await onCrossOut(at) } catch { setProblem("That didn't save, so it's still there. Please try again.") }
    finally { setSaving(false) }
  }

  return (
    <div className="mt-3 space-y-3 text-sm whitespace-normal break-words" onClick={e => e.stopPropagation()}>
      {draft !== null ? (
        <div className="space-y-2">
          <label htmlFor={id} className="font-medium text-[var(--text-main)]">What you think about {about}</label>
          <Textarea id={id} value={draft} onChange={e => setDraft(e.target.value)} disabled={saving}
            placeholder="In your own words. For example: this is high for me, even if it isn't for them." />
          {problem && <p role="alert" className="text-destructive">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            <Button size="sm" variant="outline" onClick={() => { setDraft(null); setProblem('') }} disabled={saving}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          {myRead && <p className="text-[var(--text-main)] whitespace-pre-wrap"><span className="font-medium">✍️ What you think: </span>{myRead}</p>}
          <Button size="sm" variant="outline" className="h-auto whitespace-normal text-left" aria-label={`${myRead ? 'Change' : 'Add'} what you think about ${about}`} onClick={() => setDraft(myRead || '')}>
            {myRead ? 'Change what you think' : '✍️ Add what you think'}
          </Button>
        </div>
      )}
      {problem && draft === null && <p role="alert" className="text-destructive">{problem}</p>}
      {reads.map((r, i) => (
        <div key={`${r.at}-${i}`} className="rounded-lg border border-[var(--border-soft)] bg-[var(--surface-2)] p-3 space-y-1 text-[var(--text-main)]">
          <p className="text-xs text-[var(--text-muted)]">🤖 What {r.by} thinks · {new Date(r.at).toLocaleDateString()} · not part of the report{r.worthAttention && !r.withdrawn ? ' · 👀 worth a look' : ''}</p>
          {r.withdrawn && <p className="font-medium">Taken back by {r.withdrawn.by} on {new Date(r.withdrawn.at).toLocaleDateString()}. It never prints.{r.withdrawn.why ? ` Why: ${r.withdrawn.why}` : ''}</p>}
          <Words gone={Boolean(r.withdrawn)}>
            <p className="whitespace-pre-wrap">{r.means}</p>
            {r.askAbout && <p className="whitespace-pre-wrap"><span className="font-medium">Worth asking: </span>{r.askAbout}</p>}
            {r.tellApart && <p className="whitespace-pre-wrap"><span className="font-medium">What would tell them apart: </span>{r.tellApart}</p>}
          </Words>
          {!r.withdrawn && (
            <Button size="sm" variant="ghost" className="h-auto whitespace-normal" disabled={saving} aria-label={`Cross out what ${r.by} said about ${about}`} onClick={() => crossOut(r.at)}>
              Cross this out
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}
