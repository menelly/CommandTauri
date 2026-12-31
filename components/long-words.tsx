/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 📜 LONG WORDS: a whole radiology report is pages long, and one of them shouldn't bury everything under it.
 * It opens in place, and the button says how to get the rest, so nothing looks like it was cut.
 */
"use client";
import { useState } from 'react'
import { Button } from '@/components/ui/button'

const LONG = 700

export default function LongWords({ text, about, className = '' }: { text: string; about: string; className?: string }) {
  const [open, setOpen] = useState(false)
  if (text.length <= LONG) return <p className={`${className} whitespace-pre-wrap break-words`}>{text}</p>
  const cut = text.lastIndexOf(' ', LONG - 100)
  return (
    <div className={className}>
      <p className="whitespace-pre-wrap break-words">{open ? text : `${text.slice(0, cut > 0 ? cut : LONG - 100)}…`}</p>
      <Button size="sm" variant="outline" className="mt-2 h-auto whitespace-normal" aria-expanded={open} aria-label={`${open ? 'Show less of' : 'Show all of'} ${about}`}
        onClick={e => { e.stopPropagation(); setOpen(!open) }}>{open ? 'Show less' : 'Show all of it'}</Button>
    </div>
  )
}
