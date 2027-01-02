/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * ✋ Settings → Home screen buttons → Your own buttons. Pick what it opens, a picture, and a word or none.
 * The real name is never filled in or suggested: the picture and the word are out in the open.
 */
"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Bell, BookOpen, Cloud, Coffee, Flag, Flower2, Leaf, Moon, Music, PawPrint, Star, Sun, type LucideIcon } from "lucide-react"
import {
  LONGEST_WORD, OWN_PICTURES, ownButtonsNow, placesToChoose, removeOwnButton, setOwnButton, SLOTS,
  type OwnButtonNow, type PlaceGroup, type Slot,
} from "@/lib/widget/own-buttons"
import type { Place } from "@/lib/widget/mailbox-row"

const PICTURES: Record<(typeof OWN_PICTURES)[number], LucideIcon> = {
  star: Star, moon: Moon, sun: Sun, cloud: Cloud, leaf: Leaf, flower: Flower2, cup: Coffee, book: BookOpen, bell: Bell, flag: Flag, music: Music, paw: PawPrint,
}
const asValue = (p: Place) => `${p.kind}:${p.id}`
const asPlace = (v: string): Place => ({ kind: v.startsWith('routine:') ? 'routine' : 'tracker', id: v.slice(v.indexOf(':') + 1) })

export function OwnButtons({ pin }: { pin: string }) {
  const [now, setNow] = useState<OwnButtonNow[]>([])
  const [groups, setGroups] = useState<PlaceGroup[]>([])
  const [editing, setEditing] = useState<Slot | null>(null)
  const [opens, setOpens] = useState('')
  const [picture, setPicture] = useState('')
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')

  const refresh = useCallback(async () => {
    setNow(await ownButtonsNow(pin))
    setGroups(await placesToChoose(pin))
  }, [pin])
  useEffect(() => { refresh().catch(() => setSaid("Couldn't read your buttons just now.")) }, [refresh])

  const edit = (slot: Slot) => {
    const b = now.find(x => x.slot === slot)
    setOpens(b?.place && b.opens.state === 'ok' ? asValue(b.place) : '')
    setPicture(b?.picture ?? '')
    setWord(b?.word ?? '')
    setSaid('')
    setEditing(slot)
  }
  const doing = async (work: () => Promise<void>, done: string) => {
    setBusy(true)
    try { await work(); setEditing(null); setSaid(done) } catch { setSaid("That wasn't saved. Nothing changed.") }
    await refresh().catch(() => {})
    setBusy(false)
  }

  return (
    <section className="space-y-2" aria-labelledby="own-buttons-title">
      <h3 id="own-buttons-title" className="font-medium">Your own buttons</h3>
      <p className="text-sm text-muted-foreground">One tap to the tracker or routine you use most. Only on the large size.</p>
      {SLOTS.map(slot => {
        const b = now.find(x => x.slot === slot)
        const Picture = b && PICTURES[b.picture as keyof typeof PICTURES]
        if (editing === slot) return (
          <div key={slot} className="space-y-3 rounded-md border-2 border-primary p-3">
            <p className="font-medium">Button {slot}</p>
            <label className="block text-sm">What it opens
              <select value={opens} disabled={busy} onChange={e => setOpens(e.target.value)}
                className="mt-1 h-12 w-full rounded-md border border-input bg-background px-2 text-base text-foreground">
                <option value="">Pick one</option>
                {groups.map(g => (
                  <optgroup key={g.label} label={g.label}>
                    {g.places.map(p => <option key={asValue(p.place)} value={asValue(p.place)}>{p.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <fieldset disabled={busy}>
              <legend className="text-sm">Picture</legend>
              <div className="mt-1 grid grid-cols-6 gap-1">
                {OWN_PICTURES.map(name => {
                  const Icon = PICTURES[name]
                  return (
                    <label key={name} className={`flex h-12 cursor-pointer items-center justify-center rounded-md border-2 focus-within:ring-2 focus-within:ring-ring ${picture === name ? 'border-primary bg-primary/15' : 'border-border'}`}>
                      <input type="radio" name={`own-picture-${slot}`} value={name} checked={picture === name} onChange={() => setPicture(name)} className="sr-only" />
                      <Icon className="h-6 w-6" aria-hidden="true" /><span className="sr-only">{name}</span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
            <label className="block text-sm">A word of your own, or nothing
              <Input value={word} maxLength={LONGEST_WORD} disabled={busy} autoComplete="off" onChange={e => setWord(e.target.value)} className="mt-1 h-12 text-base" />
            </label>
            <p className="text-sm font-medium">The picture and the word are on your home screen for anyone to see, so pick ones you don&apos;t mind people reading. What the button opens stays locked in here.</p>
            <div className="flex flex-wrap gap-2">
              <Button className="h-12" disabled={busy || !opens || !picture}
                onClick={() => doing(() => setOwnButton({ slot, picture, word }, asPlace(opens)), `Button ${slot} is ready.`)}>Save</Button>
              <Button variant="outline" className="h-12" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
              {b && <Button variant="outline" className="ml-auto h-12" disabled={busy} onClick={() => doing(() => removeOwnButton(slot), `Button ${slot} is gone.`)}>Remove</Button>}
            </div>
          </div>
        )
        return (
          <div key={slot} className="flex min-h-14 items-center gap-3 rounded-md border border-border px-3 py-2">
            {Picture ? <Picture className="h-6 w-6 shrink-0" aria-hidden="true" /> : <span className="h-6 w-6 shrink-0 rounded border border-dashed border-border" aria-hidden="true" />}
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{b?.word || `Button ${slot}`}</span>
              <span className="block break-words text-sm text-muted-foreground">
                {!b ? 'Not set up' : b.opens.state === 'ok' ? `Opens ${b.opens.name}` : 'Needs a new choice: what it opened is hidden or gone.'}
              </span>
            </span>
            <Button variant="outline" className="h-11 shrink-0" disabled={busy || editing !== null} aria-label={`${b ? 'Change' : 'Set up'} button ${slot}`} onClick={() => edit(slot)}>{b ? 'Change' : 'Set up'}</Button>
          </div>
        )
      })}
      <p role="status" className="min-h-5 text-sm font-medium">{said}</p>
    </section>
  )
}
