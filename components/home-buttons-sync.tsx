/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔘 Runs while somebody is unlocked, on Android only: files taps from the home screen buttons, keeps
 * their colours (and the day count, if that's switched on) up to date, and takes you to Routines when
 * that's the button you came in through. Shows nothing, except "which should stay?" when numbers picked
 * out there differ from the ones already in the app.
 */
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useUser } from '@/lib/contexts/user-context'
import { useToast } from '@/hooks/use-toast'
import { homeButtons } from '@/lib/widget/bridge'
import {
  answerNumbersQuestion, openNumbersQuestions, recolourHomeButtons, syncHomeButtons, type NumbersQuestion,
} from '@/lib/widget/home-buttons'
import HomeButtonsQuestion from '@/components/home-buttons-question'
import { OPEN_HOME_BUTTONS, SURVIVAL_CHANGED } from '@/lib/widget/changed'
import { whereDoesItGo } from '@/lib/widget/own-buttons'
import { hasUnsavedWords, watchForUnsavedWords } from '@/lib/unsaved-words'
import { confirmAsync } from '@/components/ui/confirm-host'
import { themeColours } from '@/lib/widget/button-colours'

export default function HomeButtonsSync() {
  const { userPin } = useUser()
  const { toast } = useToast()
  const router = useRouter()
  const [question, setQuestion] = useState<NumbersQuestion | null>(null)
  const later = useRef(new Set<string>()) // closed without an answer: not again until the next unlock

  const askNext = useCallback(async () => {
    const open = await openNumbersQuestions()
    setQuestion(open.find(q => !later.current.has(q.day + q.home.at)) ?? null)
  }, [])

  useEffect(() => {
    const phone = homeButtons()
    if (!phone || !userPin) return
    let gone = false
    let lastColours = ''

    const catchUp = async () => {
      const { on, filed, unreadable } = await syncHomeButtons(userPin)
      if (gone) return
      await askNext() // also when the buttons were switched off meanwhile: an open question is still open
      if (gone || !on) return
      if (filed) window.dispatchEvent(new CustomEvent(SURVIVAL_CHANGED, { detail: 'from-buttons' }))
      if (unreadable) {
        toast({
          title: unreadable === 1 ? "One home screen tap couldn't be read" : `${unreadable} home screen taps couldn't be read`,
          description: 'If a check-in looks missing, this is why. Your other records are fine.',
          duration: 12000,
        })
      }
      const colours = themeColours()
      if (JSON.stringify(colours) === lastColours) return
      await recolourHomeButtons(colours)
      lastColours = JSON.stringify(colours)
    }
    const quietly = () => { catchUp().catch(() => console.warn('[home buttons] could not catch up; the taps are still waiting')) }

    const arrived = async () => {
      const { wanted } = await phone.session(true)
      if (gone || !wanted) return
      let href = '/routines'
      const own = wanted.match(/^own-([123])$/)
      if (own) {
        const goes = await whereDoesItGo(userPin, Number(own[1]))
        if (gone || goes.state === 'none') return // somebody else's button: just the app, as always
        if (goes.state === 'gone') {
          toast({ title: 'That button needs a new choice', description: 'What it opened is hidden or gone. You can pick again in Settings, Home screen buttons.', duration: 12000 })
          href = '/'
        } else href = goes.href
      } else if (wanted === 'settings') {
        href = '/settings?section=homebuttons'
        if (window.location.pathname.startsWith('/settings')) { window.dispatchEvent(new Event(OPEN_HOME_BUTTONS)); return }
      } else if (wanted !== 'routines') return
      const here = window.location.pathname.replace(/(.)\/$/, '$1') + window.location.search
      if (here === href) return
      if (hasUnsavedWords() && !(await confirmAsync({
        title: 'Leave this page?',
        description: "You've typed something here that may not be saved yet.",
        confirmText: 'Leave', cancelText: 'Stay here',
      }))) return
      if (!gone) router.push(href)
    }

    const stopWatching = watchForUnsavedWords()
    void arrived().catch(() => {})
    quietly()
    const onLook = () => {
      if (document.visibilityState === 'visible') void arrived().catch(() => {})
      quietly() // also on the way out, so the home screen is right when it appears
    }
    const onChange = (e: Event) => { if ((e as CustomEvent).detail !== 'from-buttons') quietly() }
    document.addEventListener('visibilitychange', onLook)
    window.addEventListener('focus', onLook)
    window.addEventListener(SURVIVAL_CHANGED, onChange)
    return () => {
      gone = true
      stopWatching()
      document.removeEventListener('visibilitychange', onLook)
      window.removeEventListener('focus', onLook)
      window.removeEventListener(SURVIVAL_CHANGED, onChange)
      void phone.session(false).catch(() => {})
    }
  }, [userPin, router, toast, askNext])

  if (!question) return null
  return (
    <HomeButtonsQuestion
      key={question.day + question.home.at}
      question={question}
      onLater={() => { later.current.add(question.day + question.home.at); void askNext().catch(() => setQuestion(null)) }}
      onAnswer={keep => {
        answerNumbersQuestion(question, keep)
          .then(() => { window.dispatchEvent(new CustomEvent(SURVIVAL_CHANGED, { detail: 'from-buttons' })); return syncHomeButtons(userPin) })
          .then(askNext) // the next one, or the same one again if the day changed meanwhile
          .catch(() => {
            setQuestion(null)
            toast({ title: "That wasn't saved", description: 'Nothing changed. It asks again next time you unlock.', variant: 'destructive' })
          })
      }}
    />
  )
}
