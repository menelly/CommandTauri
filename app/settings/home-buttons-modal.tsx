/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔘 Settings → Home screen buttons (Android only). Off until somebody switches them on here.
 *
 * Ren asked for a VERY CLEAR note about what other people can see: "very helpful for SOME, dangerous
 * for others." So the note is big, it's one note and not a wall, and it changes with the switch so it
 * always says what's true right now.
 */
"use client"

import { useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { useConfirmDialog } from "@/components/ui/confirm-dialog"
import { Eye, LayoutGrid, Lock } from "lucide-react"
import { useUser } from "@/lib/contexts/user-context"
import { OwnButtons } from "./home-buttons-own"
import { isDemoSession } from "@/lib/database/session-crypto"
import type { ButtonSettings, ButtonSize, ButtonStatus } from "@/lib/widget/bridge"
import {
  changeHomeButtons, clearUnreadableTaps, homeButtonsNow, placeHomeButtons, settingsOf, turnOffHomeButtons, turnOnHomeButtons,
} from "@/lib/widget/home-buttons"
import { LAVENDER_SKY, TAUPE, themeColours } from "@/lib/widget/button-colours"
import { BUTTON_SOLID, cssGlass, GLASS_STEPS, glassStep, glassTint, PANEL_SOLID } from "@/lib/widget/glass"

/** A tiny widget over a tiny wallpaper, so you can see what each step does before picking it. */
function GlassPreview({ step, colours, dull }: { step: number; colours: Record<string, number>; dull: boolean }) {
  const main = { backgroundColor: cssGlass(glassTint(colours.strong, step, 'main', dull), BUTTON_SOLID[step]) }
  const other = { backgroundColor: cssGlass(glassTint(colours.soft, step, 'other', dull), BUTTON_SOLID[step]) }
  const panel = step === 0 ? colours.back : glassTint(colours.strong, step, 'panel', dull)
  return (
    <span aria-hidden="true" className="h-12 w-20 shrink-0 rounded p-1"
      style={{ background: 'linear-gradient(115deg, #ffffff 0 30%, #f6b73c 30% 50%, #3aa17e 50% 72%, #1b2a4a 72%)' }}>
      <span className="flex h-full w-full gap-1 rounded p-1" style={{ backgroundColor: cssGlass(panel, PANEL_SOLID[step]) }}>
        <span className="flex-[1.5] rounded-sm" style={main} />
        <span className="flex flex-1 flex-col gap-1"><span className="flex-1 rounded-sm" style={other} /><span className="flex-1 rounded-sm" style={other} /></span>
      </span>
    </span>
  )
}

interface HomeButtonsModalProps {
  isOpen: boolean
  onClose: () => void
}

export function HomeButtonsModal({ isOpen, onClose }: HomeButtonsModalProps) {
  const { userPin } = useUser()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [status, setStatus] = useState<ButtonStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const on = status !== null
  const show = !!status?.show
  const numbers = !!status?.numbers
  const { look, clear, style } = settingsOf(status, {})
  const taupe = style !== 'theme'
  // For the little previews. 'Like my phone' shows whichever the phone is on now.
  const [own, setOwn] = useState(LAVENDER_SKY)
  const night = style === 'taupe-dark' || (style === 'taupe-auto' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const previewColours = taupe ? TAUPE[night ? 'dark' : 'light'] : own

  const refresh = useCallback(async () => setStatus((await homeButtonsNow()).status), [])

  useEffect(() => {
    if (!isOpen) return
    setSaid('')
    setOwn(themeColours())
    refresh().catch(() => setSaid("Couldn't check the buttons just now."))
    const again = () => { if (document.visibilityState === 'visible') refresh().catch(() => {}) }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [isOpen, refresh])

  const doing = async (work: () => Promise<string | void>, wentWrong: string) => {
    setBusy(true)
    setSaid('')
    try { setSaid((await work()) || '') } catch { setSaid(wentWrong) }
    await refresh().catch(() => {})
    setBusy(false)
  }

  const flip = (wanted: boolean) => doing(async () => {
    if (wanted) {
      await turnOnHomeButtons(settingsOf(null, themeColours()))
      return 'Turned on. Now pick a size to add.'
    }
    const { left } = await turnOffHomeButtons(userPin)
    if (left) {
      const sure = await confirm({
        title: 'Some taps are not saved yet',
        description: `${left} tap${left === 1 ? '' : 's'} from your home screen could not be saved to your records. If you turn the buttons off now, ${left === 1 ? 'it is' : 'they are'} gone.`,
        confirmText: 'Turn off anyway', cancelText: 'Keep them on', destructive: true,
      })
      if (!sure) return
      await turnOffHomeButtons(userPin, true)
    }
    return 'Turned off. Everything the buttons kept on this phone is erased.'
  }, wanted ? "That didn't work, so the buttons are still off." : "That didn't work, so the buttons are still on.")

  const change = (next: Partial<ButtonSettings>) => doing(
    () => changeHomeButtons(userPin, { ...settingsOf(status, themeColours()), ...next }), "That change wasn't saved.")

  /** The one clear warning. It names everything that will be on the home screen, and nothing shows before a yes. */
  const confirmShowing = () => confirm({
    title: '⚠️ Anyone who sees your home screen will see this',
    description:
      "Your day count, whether you checked in, and today's Body and Mind numbers will sit on your home screen in the open. No PIN.\n\n" +
      'That is very helpful for some people and dangerous for others. If someone who sees your phone could use it against you, leave this off.',
    confirmText: 'Show it', cancelText: 'Leave it off', destructive: true,
  })
  const flipShow = async (wanted: boolean) => {
    if (wanted && !(await confirmShowing())) return
    await change({ show: wanted, numbers: wanted })
  }

  const place = (size: ButtonSize) => doing(async () =>
    (await placeHomeButtons(size)) === ''
      ? 'Your phone is asking where to put them.'
      : 'Your home screen needs you to add these by hand: press and hold an empty spot, pick Widgets, find Chaos Command.',
    "Couldn't add the buttons.")

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LayoutGrid className="h-5 w-5" />
            Home screen buttons
          </DialogTitle>
          <DialogDescription>
            Check in, open Routines, or log out, right from your phone&apos;s home screen.
          </DialogDescription>
        </DialogHeader>

        {isDemoSession() ? (
          <p className="text-sm">The sample profile can&apos;t have these. Open your own profile to set them up.</p>
        ) : (
          <div className="mt-2 space-y-4">
            <div className="flex min-h-11 items-center justify-between gap-4">
              <label htmlFor="home-buttons-on" className="font-medium">Use home screen buttons</label>
              <Switch id="home-buttons-on" checked={on} disabled={busy} onCheckedChange={flip} />
            </div>

            {on && (
              <>
                <div className="flex min-h-11 items-center justify-between gap-4">
                  <label htmlFor="home-buttons-show" className="font-medium">Show my day count and numbers</label>
                  <Switch id="home-buttons-show" checked={show} disabled={busy} onCheckedChange={flipShow} />
                </div>

                {show ? (
                  <div id="home-buttons-note" className="rounded-lg border-4 border-destructive p-4">
                    <p className="flex items-start gap-2 text-xl font-bold">
                      <Eye className="mt-1 h-6 w-6 shrink-0" /> ANYONE who sees your home screen can read {numbers ? "your day count, whether you checked in, and today's Body and Mind numbers" : 'your day count, and whether you checked in'}. No PIN.
                    </p>
                    <p className="mt-2 text-base">
                      If that could put you in danger, turn this off. Everything else still takes your PIN, unless you left the app open.
                    </p>
                    <p className="mt-2 text-base">Logging out hides it all until you unlock again.</p>
                    {!numbers && (
                      <div className="mt-3 border-t border-border pt-3">
                        <p className="text-base">New: today&apos;s Body and Mind numbers can show too, so you can check or change them out there. They don&apos;t show unless you say yes.</p>
                        <Button variant="outline" className="mt-2 h-12" disabled={busy} onClick={async () => { if (await confirmShowing()) await change({ show: true, numbers: true }) }}>Show the numbers too</Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div id="home-buttons-note" className="rounded-lg border-4 border-primary p-4">
                    <p className="flex items-start gap-2 text-xl font-bold">
                      <Lock className="mt-1 h-6 w-6 shrink-0" /> Your records stay locked. The buttons don&apos;t show them.
                    </p>
                    <p className="mt-2 text-base">
                      Anyone using your unlocked phone can see and press them. Getting into your records still takes your PIN, unless you left the app open.
                    </p>
                  </div>
                )}

                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="font-medium">Style</legend>
                  {([
                    ['theme', 'My theme', 'The colors you use in the app.'],
                    ['taupe-light', 'Taupe, light', 'Flat, square, no pictures.'],
                    ['taupe-dark', 'Taupe, dark', 'The same, in dark brown.'],
                    ['taupe-auto', 'Taupe, like my phone', "Follows your phone's light or dark setting."],
                  ] as const).map(([value, name, about]) => (
                    <label key={value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2">
                      <input type="radio" name="home-buttons-style" value={value} checked={style === value} onChange={() => change({ style: value })} className="h-5 w-5 accent-primary" />
                      <span><span className="font-medium">{name}</span> <span className="text-sm text-muted-foreground">{about}</span></span>
                    </label>
                  ))}
                </fieldset>

                {taupe ? (
                  <p className="text-sm text-muted-foreground">Taupe always uses the plain words: “Check in.” Nothing about health.</p>
                ) : (
                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="font-medium">What they say</legend>
                  {([
                    ['plain', 'Plain', '“Check in.” Nothing about health.'],
                    ['unicorn', '🦄 Unicorn', '“I survived today,” with the cheering unicorn.'],
                  ] as const).map(([value, name, about]) => (
                    <label key={value} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2">
                      <input type="radio" name="home-buttons-look" value={value} checked={look === value} onChange={() => change({ look: value })} className="h-5 w-5 accent-primary" />
                      <span><span className="font-medium">{name}</span> <span className="text-sm text-muted-foreground">{about}</span></span>
                    </label>
                  ))}
                </fieldset>
                )}

                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="font-medium">How see-through</legend>
                  <p className="text-sm text-muted-foreground">Clearer is also darker and less bright. The words stay readable.</p>
                  {GLASS_STEPS.map((name, step) => (
                    <label key={name} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2">
                      <input type="radio" name="home-buttons-glass" value={step} checked={glassStep(clear) === step} onChange={() => change({ clear: step * 25 })} className="h-5 w-5 accent-primary" />
                      <span className="flex-1 font-medium">{name}</span>
                      <GlassPreview step={step} colours={previewColours} dull={taupe} />
                    </label>
                  ))}
                </fieldset>

                {userPin && <OwnButtons pin={userPin} />}

                <div className="grid grid-cols-3 gap-2">
                  {([['small', '2 by 2'], ['wide', '4 by 1'], ['large', '5 by 3']] as const).map(([size, cells]) => (
                    <Button key={size} className="h-16 flex-col gap-0" disabled={busy} aria-describedby="home-buttons-note" onClick={() => place(size)}>
                      <span>Add {size}</span><span className="text-xs font-normal">{cells}</span>
                    </Button>
                  ))}
                </div>

                <p className="text-sm text-muted-foreground">
                  A check-in from the home screen is sealed until you next unlock the app, then it&apos;s counted for the day you tapped.
                  Their Log out button closes the app completely.
                </p>

                {!!status?.unreadable && (
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span>{status.unreadable} tap{status.unreadable === 1 ? '' : 's'} couldn&apos;t be read, so {status.unreadable === 1 ? "it isn't" : "they aren't"} in your records.</span>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => doing(clearUnreadableTaps, "That didn't work.")}>Clear</Button>
                  </div>
                )}
              </>
            )}
            <p role="status" className="min-h-5 text-sm font-medium">{said}</p>
          </div>
        )}
        {confirmDialog}
      </DialogContent>
    </Dialog>
  )
}
