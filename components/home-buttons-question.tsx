/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🤝 "Which should stay?" Numbers picked on the home screen never replace numbers already in the app by
 * themselves. When the two differ, this asks. Both answers look the same and neither is pre-picked.
 * Closing it changes nothing, and it asks again at the next unlock.
 */
'use client'

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useRef } from 'react'
import { storedDay } from '@/lib/utils/local-day'
import { todayKey } from '@/lib/survival-check'
import type { NumbersQuestion } from '@/lib/widget/home-buttons'

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0')
const say = (n: { physical: number; mental: number }) => `Body ${signed(n.physical)}, Mind ${signed(n.mental)}`

export default function HomeButtonsQuestion({ question, onAnswer, onLater }: {
  question: NumbersQuestion
  onAnswer: (keep: 'home' | 'app') => void
  onLater: () => void
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const day = question.day === todayKey()
    ? 'Today'
    : storedDay(question.day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
  return (
    <Dialog open onOpenChange={open => { if (!open) onLater() }}>
      <DialogContent
        className="max-w-sm"
        onInteractOutside={e => e.preventDefault()}
        // Start on the question, not on an answer: a stray Enter mustn't choose.
        onOpenAutoFocus={e => { e.preventDefault(); title.current?.focus() }}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">Which should stay?</DialogTitle>
          <DialogDescription className="text-left text-base">
            You picked {say(question.home)} on your home screen. {day} already has {say(question.app)}.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button variant="outline" className="h-auto min-h-14 flex-col gap-0 whitespace-normal py-2" onClick={() => onAnswer('home')}>
            <span className="font-semibold">{say(question.home)}</span><span className="text-xs">from your home screen</span>
          </Button>
          <Button variant="outline" className="h-auto min-h-14 flex-col gap-0 whitespace-normal py-2" onClick={() => onAnswer('app')}>
            <span className="font-semibold">{say(question.app)}</span><span className="text-xs">already in the app</span>
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">Not sure? Close this and nothing changes. It asks again next time you unlock.</p>
      </DialogContent>
    </Dialog>
  )
}
