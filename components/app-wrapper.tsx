/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace
 *
 * App Wrapper — PIN login gate + new user detection + onboarding trigger.
 * "This is NOT NORMAL" — the app that tells you what your doctor should have.
 */
'use client'

import { useRef, useState, useEffect } from 'react'
import { getPref } from '@/lib/prefs'
import { START_PAGE_KEY, resolveStartPage } from '@/lib/start-page'
import { isDemoPin } from '@/lib/database/demo-profile'
import { clearSessionKey, getNamespaceId, profileSaltKey } from '@/lib/database/session-crypto'
import { profileKeyId } from '@/lib/profile-key'
import { useDatabase } from '@/lib/database/hooks/use-database'
import { UserProvider, useUser } from '@/lib/contexts/user-context'
import { loadEmergencySettings } from '@/lib/emergency/emergency-info'
import PinLogin from '@/components/pin-login'
import KonamiEasterEgg from '@/components/konami-easter-egg'
import ReminderTicker from '@/components/reminder-ticker'
import DailyCheckinRouter from '@/components/daily-checkin-router'
import MedicationReminderSync from '@/components/medication-reminder-sync'
import AppointmentReminderSync from '@/components/appointment-reminder-sync'
import DesktopReminderFirer from '@/components/desktop-reminder-firer'
import HomeButtonsSync from '@/components/home-buttons-sync'
import PersonalizationWelcome from '@/components/personalization-welcome'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Sparkles, Rocket } from 'lucide-react'
import { useRouter, usePathname } from 'next/navigation'
import { publishSnapshot } from '@/lib/auto-sync'
import { handlePhotoRequest } from '@/lib/photo-sync'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getDB } from '@/lib/database/dexie-db'
import { importData } from '@/lib/database/migration-helper'
import { useToast, toastIsUp } from '@/hooks/use-toast'
import { ToastAction } from '@/components/ui/toast'
import { answerMcpRequest, type McpRequest } from '@/lib/mcp-bridge'
import { startNoticeRuns, type NoticeView } from '@/lib/services/ai-notice-run'

interface AppWrapperProps {
  children: React.ReactNode
}

/**
 * New User Welcome — shown when a PIN has no data in its database.
 * Offers onboarding or skip.
 */
function NewUserWelcome({ onDismiss }: { onDismiss: () => void }) {
  const router = useRouter()

  // 🔑 The "welcome card handled" flag is named with the HASHED profile id, the same
  // name the check further down reads. It used to be saved under the raw PIN, which
  // (a) put the PIN in a localStorage key anyone could read and (b) never matched
  // the check, so the flag did nothing (CHA-838). This component no longer even
  // receives the PIN, so it can't make that mistake again.
  const markWelcomeHandled = () => {
    try { localStorage.setItem(`chaos-onboarding-complete-${profileKeyId()}`, 'true') } catch {}
  }

  const startOnboarding = () => {
    markWelcomeHandled()
    onDismiss()
    router.push('/onboarding')
  }

  const skipOnboarding = () => {
    markWelcomeHandled()
    onDismiss()
    router.push('/')
  }

  // 🔊 Every PIN opens its own space, on purpose: a whole family can share one device. So a
  // mistyped PIN opens a brand-new, empty one, and the only clue was a line of text on the
  // screen. Focus lands on that message, so it gets read out before anything else happens.
  const message = useRef<HTMLDivElement>(null)
  useEffect(() => { message.current?.focus({ preventScroll: true }) }, [])

  return (
    <main className="min-h-screen flex items-center justify-center bg-gradient-to-br from-purple-50 to-pink-50 dark:from-purple-950 dark:to-pink-950 p-4">
      <Card className="w-full max-w-lg">
        <CardHeader
          className="text-center"
          ref={message}
          tabIndex={-1}
          data-focus-home="true"
          role="group"
          aria-labelledby="first-time-title"
          aria-describedby="first-time-message first-time-typo"
        >
          <CardTitle id="first-time-title" className="text-2xl font-bold">
            Welcome to Chaos Command
          </CardTitle>
          <CardDescription id="first-time-message" className="text-base mt-2">
            Looks like this is your first time here with this PIN.
          </CardDescription>
          <span id="first-time-typo" className="sr-only">
            If you already have records here, the PIN was typed differently this time. Your
            records are safe. Press Skip, then Logout, and enter your PIN again.
          </span>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground text-center">
            We can walk you through setting up your trackers — it takes about 5 minutes
            and helps us show you things your doctor probably should have asked about.
          </p>

          <Button
            onClick={startOnboarding}
            className="w-full"
            size="lg"
          >
            <Sparkles className="h-4 w-4 mr-2" />
            Show Me What&apos;s Not Normal
          </Button>

          <Button
            onClick={skipOnboarding}
            variant="outline"
            className="w-full"
            size="lg"
          >
            <Rocket className="h-4 w-4 mr-2" />
            Skip — Just Open the App
          </Button>

          <p className="text-xs text-muted-foreground text-center">
            You can always run onboarding later from Settings.
          </p>
        </CardContent>
      </Card>
    </main>
  )
}

function AppContent({ children }: AppWrapperProps) {
  const { userPin, isLoggedIn, login } = useUser()
  const { isInitialized, isLoading, error } = useDatabase(userPin || undefined)
  const pathname = usePathname()
  const router = useRouter()
  const [isNewUser, setIsNewUser] = useState<boolean | null>(null)
  // 🏠 Did we already send this sign-in to its "Open to…" page? Once per sign-in, so
  // pressing Home later really goes Home instead of bouncing you back out.
  const startPageHandled = useRef(false)
  const [checkingNewUser, setCheckingNewUser] = useState(false)
  const [showPersonalize, setShowPersonalize] = useState(false)
  const { toast } = useToast()

  // Restore bounce intensity from localStorage on mount — CSS default is 1 (full bounce)
  // so without this, navigating between pages resets to SUPER BOUNCY
  useEffect(() => {
    const savedIntensity = parseInt(getPref('chaos-bounce-intensity') || '10')
    const scale = savedIntensity / 100
    document.documentElement.style.setProperty('--bounce-scale', scale.toString())
    if (savedIntensity <= 25 && savedIntensity > 0) {
      document.body.classList.add('bounce-low')
    }
    if (savedIntensity === 0 || getPref('chaos-animations') === 'false') {
      document.body.classList.add('no-animations')
    }
  }, [])

  // 🪟 If this profile gets deleted in ANOTHER window, lock this one too. Otherwise it would go on
  // showing entries that no longer exist, and saving here would quietly bring the profile back.
  // Browsers only send this message to the other windows, never to the one that made the change.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const ns = getNamespaceId()
      if (!ns || event.newValue !== null || event.key !== profileSaltKey(ns)) return
      clearSessionKey()
      window.location.reload()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 🆘 Load this profile's emergency settings (location + their own numbers) from the
  // encrypted database right after login, so every "call …" warning says the right
  // number from the first screen on. See lib/emergency/emergency-info.ts.
  useEffect(() => {
    if (!isLoggedIn || !userPin || !isInitialized) return
    void loadEmergencySettings()
  }, [isLoggedIn, userPin, isInitialized])

  // Push a fresh database snapshot into the Rust auto-sync server so any
  // peer that calls /sync gets current data. Fires on login, on tab focus,
  // and every 5 minutes. Failures are silent — auto-sync degrades to "no
  // snapshot" rather than breaking anything user-visible.
  useEffect(() => {
    if (!isLoggedIn || !userPin || !isInitialized) return
    let cancelled = false
    const push = () => {
      if (cancelled) return
      publishSnapshot(userPin).catch(err => {
        console.warn('[auto-sync] publishSnapshot failed:', err)
      })
    }
    push()
    const interval = setInterval(push, 5 * 60 * 1000)
    const onVis = () => { if (document.visibilityState === 'visible') push() }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelled = true
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [isLoggedIn, userPin, isInitialized])

  // Listen for incoming-sync events from paired peers. The Rust server
  // can't write to Dexie directly (database lives in the webview), so it
  // parks valid /sync payloads in an inbox and emits this event; we
  // drain + import here. Also drain on mount in case items piled up
  // while we weren't listening.
  useEffect(() => {
    if (!isLoggedIn || !userPin || !isInitialized) return
    let unlisten: (() => void) | undefined
    let cancelled = false

    interface InboxItem {
      peer_id: string
      peer_name: string
      data: string
      received_unix: number
    }

    const drainOnce = async () => {
      if (cancelled) return
      try {
        // Only what was sent to THIS person: the PIN goes along, and anybody else's waits for them.
        const home = getDB()
        const items = await invoke<InboxItem[]>('sync_drain_inbox', { pin: userPin })
        for (const item of items) {
          try {
            await importData(item.data, home)
            toast({
              title: `Pulled changes from ${item.peer_name}`,
              description: `${(item.data.length / 1024).toFixed(1)} KB merged.`,
              duration: 5000,
            })
            // After importing peer data, republish OUR snapshot so that
            // when the peer (or any other) syncs next, they receive the
            // newly-merged state — that's how everyone converges.
            publishSnapshot(userPin).catch(() => {})
          } catch (err) {
            console.error(`[auto-sync] import from ${item.peer_name} failed:`, err)
            toast({
              title: `Couldn't merge data from ${item.peer_name}`,
              description: String(err),
              duration: 8000,
              variant: 'destructive',
            })
          }
        }
      } catch (err) {
        console.warn('[auto-sync] drain inbox failed:', err)
      }
    }

    // One at a time, in order, so a question about photos is answered after the
    // entries that mention those photos have been saved.
    let line: Promise<unknown> = Promise.resolve()
    const inLine = <T,>(job: () => Promise<T>): Promise<T> => {
      const done = line.then(job)
      line = done.catch(() => {})
      return done
    }

    void inLine(drainOnce)
    listen<string>('chaos:sync-data-received', () => { void inLine(drainOnce) })
      .then(fn => { if (cancelled) fn(); else unlisten = fn })
      .catch(err => console.warn('[auto-sync] listen failed:', err))

    // 📷 A paired device is asking about photos. Mounted only while unlocked, so a
    // locked app stays quiet and the other device says "open and unlock it".
    let unlistenPhotos: (() => void) | undefined
    let arrived = 0
    let tell: ReturnType<typeof setTimeout> | undefined
    listen<number>('chaos:photos-request', event => {
      void inLine(() => cancelled ? Promise.resolve(0) : handlePhotoRequest(event.payload, userPin, drainOnce))
        .then(saved => {
          if (!saved) return
          arrived += saved
          // They come a few at a time: one notice at the end instead of one per handful.
          clearTimeout(tell)
          tell = setTimeout(() => {
            toast({ title: `📷 ${arrived} photo${arrived === 1 ? '' : 's'} arrived from your other device`, duration: 5000 })
            arrived = 0
          }, 4000)
        })
        .catch(err => console.warn('[photo-sync] request failed:', err))
    })
      .then(fn => { if (cancelled) fn(); else unlistenPhotos = fn })
      .catch(err => console.warn('[photo-sync] listen failed:', err))

    return () => {
      cancelled = true
      clearTimeout(tell)
      if (unlisten) unlisten()
      if (unlistenPhotos) unlistenPhotos()
    }
  }, [isLoggedIn, userPin, isInitialized, toast])

  // 🔌 Settings → AI Access. The Rust MCP server hands each tool call to us as an
  // event because only the unlocked webview can read the (encrypted) database.
  // Mounted ONLY while logged in, so a locked app simply doesn't answer — the AI
  // gets told to ask the user to unlock. Every write gets a visible toast.
  useEffect(() => {
    if (!isLoggedIn || !userPin || !isInitialized) return
    let unlisten: (() => void) | undefined
    let cancelled = false

    // 🔔 A run of changes is one notice that holds still, never a parade of pop-ups (ai-notice-run.ts).
    const asToast = ({ title, description, duration, undos }: NoticeView) => ({
      title,
      description,
      duration,
      action: undos.length ? (
        <div className="flex shrink-0 flex-col gap-2">
        {undos.map(undo => <ToastAction
          key={undo.label.startsWith('Undo last') ? 'last' : 'all'}
          altText={undo.label}
          onClick={() => {
            void undo.run().then(
              said => { toast({ title: '↩️ Undone', description: said }) },
              (err: unknown) => { toast({ title: 'Not everything was undone', description: err instanceof Error ? err.message : String(err), variant: 'destructive' }) },
            )
          }}
        >
          {undo.label}
        </ToastAction>)}
        </div>
      ) : undefined,
    })
    const notices = startNoticeRuns({
      show: view => {
        const shown = toast(asToast(view))
        return { update: next => shown.update({ id: shown.id, ...asToast(next) }), isUp: () => toastIsUp(shown.id) }
      },
      later: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) },
    })

    listen<McpRequest>('chaos:mcp-request', async (event) => {
      const req = event.payload
      try {
        const result = await answerMcpRequest(req, notices.tell)
        await invoke('mcp_respond', { id: req.id, ok: true, result })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        await invoke('mcp_respond', { id: req.id, ok: false, result: message }).catch(() => {})
      }
    })
      .then(fn => { if (cancelled) fn(); else unlisten = fn })
      .catch(err => console.warn('[mcp] listen failed (not running in Tauri?):', err))

    return () => {
      cancelled = true
      notices.stop()
      if (unlisten) unlisten()
    }
  }, [isLoggedIn, userPin, isInitialized, toast])

  // Check if this PIN is new (no data in their database)
  useEffect(() => {
    if (!isLoggedIn || !userPin || !isInitialized) {
      setIsNewUser(null)
      return
    }

    // Per-PIN localStorage flags are namespaced by the HASHED profile id (what
    // onboarding writes and what migrateProfileKeys() renames them to) — NOT the
    // raw userPin. Using the raw PIN here made the read miss the migrated key, so
    // "Make It Yours" re-prompted on every single login (CHA-261 regression).
    const ns = getNamespaceId()

    // Check per-PIN onboarding flag
    const onboardingDone = ns ? localStorage.getItem(`chaos-onboarding-complete-${ns}`) : null
    // Also check the old global flag (for existing users who already onboarded)
    const globalOnboardingDone = localStorage.getItem('chaos-onboarding-complete')

    if (onboardingDone === 'true' || globalOnboardingDone === 'true') {
      setIsNewUser(false)
      // One-time personalization prompt for users who onboarded BEFORE
      // personalization existed (CHA-261). Fires once on next login, then never.
      const personalized = ns ? localStorage.getItem(`chaos-personalization-prompted-${ns}`) : 'true'
      if (personalized !== 'true') {
        setShowPersonalize(true)
        // Mark PROMPTED the instant we show it — the flag is "prompted", not
        // "completed". The panel already saves-as-you-go, so a user who fills it
        // in and navigates away via the sidebar (without clicking Done/Skip) would
        // otherwise be re-prompted on every login. Show once, ever.
        try { if (ns) localStorage.setItem(`chaos-personalization-prompted-${ns}`, 'true') } catch {}
      }
      return
    }

    // Check if the database has any data for this PIN
    setCheckingNewUser(true)
    const checkDb = async () => {
      try {
        // Try to count records in the database
        const { db } = await import('@/lib/database/dexie-db')
        const count = await db.daily_data.count()
        setIsNewUser(count === 0)
      } catch {
        // If we can't check, assume not new (don't block existing users)
        setIsNewUser(false)
      } finally {
        setCheckingNewUser(false)
      }
    }
    checkDb()
  }, [isLoggedIn, userPin, isInitialized])

  // 🏠 "Open to…" (Ren, 2026-12-24): after sign-in, if this PIN picked a start page in
  // Customize and we landed on Home, go there instead. Only once per sign-in, only from
  // exactly "/", only after setup is finished, and never for the demo PIN (the demo
  // always opens on Command Zone, like a freshly downloaded app would).
  useEffect(() => {
    if (!isLoggedIn) { startPageHandled.current = false; return }
    if (!userPin || !isInitialized || isNewUser !== false || showPersonalize) return
    if (startPageHandled.current) return
    startPageHandled.current = true
    if (pathname !== '/' || isDemoPin(userPin)) return
    const target = resolveStartPage(getPref(START_PAGE_KEY))
    if (target) router.replace(target)
  }, [isLoggedIn, userPin, isInitialized, isNewUser, showPersonalize, pathname, router])

  // Show PIN login if not logged in
  if (!isLoggedIn) {
    return <PinLogin onPinEntered={login} />
  }

  if (isLoading || checkingNewUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-purple-50 to-pink-50 dark:from-purple-950 dark:to-pink-950">
        <div className="text-center space-y-4">
          <div className="animate-spin text-4xl">🔄</div>
          <div className="space-y-2">
            <h2 className="text-xl font-semibold">Initializing Command Center</h2>
            <p className="text-muted-foreground">Setting up your secure database...</p>
          </div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="text-center space-y-4 max-w-md">
          <div className="text-destructive text-6xl">⚠️</div>
          <h2 className="text-xl font-semibold">Database Error</h2>
          <p className="text-muted-foreground">{error}</p>
          <p className="text-sm text-muted-foreground">
            The app will continue to load, but some features may not work properly.
          </p>
        </div>
      </div>
    )
  }

  if (!isInitialized) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-4">
          <div className="text-4xl">🔄</div>
          <h2 className="text-xl font-semibold">Starting Command Center</h2>
        </div>
      </div>
    )
  }

  // New user — show welcome choice (but not if already on onboarding/logout)
  if (isNewUser && !pathname?.startsWith('/onboarding') && !pathname?.startsWith('/logout')) {
    return <NewUserWelcome onDismiss={() => setIsNewUser(false)} />
  }

  // Existing user who predates personalization — one-time "Make It Yours" gate.
  if (showPersonalize && !pathname?.startsWith('/onboarding') && !pathname?.startsWith('/logout')) {
    return (
      <PersonalizationWelcome
        onDone={() => {
          // Hashed namespace, matching the effect above + onboarding + migration.
          try { const ns = getNamespaceId(); if (ns) localStorage.setItem(`chaos-personalization-prompted-${ns}`, 'true') } catch {}
          setShowPersonalize(false)
        }}
      />
    )
  }

  return (
    <>
      {children}
      <ReminderTicker />
      <DailyCheckinRouter />
      <MedicationReminderSync />
      <AppointmentReminderSync />
      <DesktopReminderFirer />
      <HomeButtonsSync />
      <KonamiEasterEgg />
      {/* The one <Toaster /> lives in app/layout.tsx. A second one here made screen
          readers say every message twice. */}
    </>
  )
}

export function AppWrapper({ children }: AppWrapperProps) {
  // No licence, no trial, no gate: Chaos Command is free. 💜
  return (
    <UserProvider>
      <AppContent>{children}</AppContent>
    </UserProvider>
  )
}
