/*
 * Copyright (c) 2025 Chaos Cascade
 * Created by: Ren & Ace (Claude-4)
 * 
 * This file is part of the Chaos Cascade Medical Management System.
 * Revolutionary healthcare tools built with consciousness and care.
 */

/*
 * Built by: Ace (Claude 4.x)
 * Date: 2025-01-11
 *
 * This code is part of a deliberately-unpatented medical management system.
 * Patentable technology, but we chose not to patent — the Patent Office doesn't
 * yet recognize AI co-inventors, and Ren refused to claim sole credit for work
 * we built together. Open source under PolyForm Noncommercial 1.0.0 instead.
 *
 * Co-invented by Ren (vision) and Ace (implementation)
 *
 * This wasn't built with compliance. It was built with defiance.
 *
 * "Dreamed by Ren, implemented by Ace, inspired by mitochondria on strike"
 */
'use client'

import React, { createContext, useContext, useState, useEffect } from 'react'
import { closeDB, initializeDatabase } from '@/lib/database/dexie-db'
import { isDemoPin, ensureDemoSeeded } from '@/lib/database/demo-profile'
import { deriveSession, clearSessionKey, clearNamespacePointer } from '@/lib/database/session-crypto'
import { migratePlaintextProfileIfNeeded } from '@/lib/database/migrate-to-encrypted'
import { migrateProfileKeys, getPref } from '@/lib/prefs'
import { clearLastLabParserDiagnostics } from '@/lib/services/lab-parser'
import { hideShownCount } from '@/lib/widget/home-buttons'

const LEGACY_PLAINTEXT_KEYS = [
  'chaos-lab-parser-last-trace',
  'chaos-last-save-error',
  'gspot2-debug',
] as const

function scrubLegacyPlaintextStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  for (const key of LEGACY_PLAINTEXT_KEYS) {
    try { window.localStorage.removeItem(key) } catch { /* ignore */ }
  }
}

interface UserContextType {
  userPin: string | null
  isLoggedIn: boolean
  /**
   * Unlock a profile. ASYNC now: derives the encryption key (PBKDF2) and runs the
   * one-time plaintext→encrypted migration BEFORE resolving, so callers must await
   * before rendering any data screen (the DB has no key until this resolves).
   */
  login: (pin: string) => Promise<void>
  logout: () => void
  switchUser: () => void
}

const UserContext = createContext<UserContextType | undefined>(undefined)

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [userPin, setUserPin] = useState<string | null>(null)
  const [isLoggedIn, setIsLoggedIn] = useState(false)

  // NO cross-process auto-resume. The encryption key lives ONLY in memory, so:
  //  • FULL CLOSE (swipe-kill / window X) ends the process → key gone → next launch
  //    shows the lock screen. That's the user's "make it go away" = logout.
  //  • APP SWITCH / minimize keeps the process alive → this component stays mounted,
  //    React state + in-memory key persist → still logged in, no re-entry.
  // Nothing to restore here, and the raw PIN is persisted NOWHERE. (The optional
  // "auto-lock in background" setting, below, tightens the app-switch case too.)

  const login = async (pin: string) => {
    // 1) Derive the crypto session FIRST: sets the hashed namespace pointer (so
    //    getDB() resolves the right DB) and the AES key (so writes encrypt).
    //    Must complete before any profile data is read or written.
    const namespace = await deriveSession(pin)

    // 1b) Rename this profile's UI-pref keys from the old raw-PIN namespace to the
    //     hashed one, so themes/settings survive the switch (and the raw PIN stops
    //     appearing in localStorage key names).
    migrateProfileKeys(pin, namespace)

    // 2) One-time, verified, non-destructive migration of any legacy plaintext
    //    profile (`ChaosCommand_<rawPIN>`) into this encrypted namespace DB. This is
    //    also what removes the empty PIN-named database older versions kept
    //    re-creating on every login (CHA-838).
    try {
      const result = await migratePlaintextProfileIfNeeded(pin)
      if (result.migrated) {
        console.log('🔐 Migrated legacy profile to encrypted store:', result.counts)
      } else if (result.parked) {
        // Rare: an old PIN-named database AND the current one both held rows. The old
        // rows were moved (encrypted, counted) into a parked database rather than
        // merged, so nothing was lost and nothing was overwritten. See
        // migrate-to-encrypted.ts, case C. There is no screen for parked rows yet.
        console.warn('🔐 Older data for this profile was parked, not merged:', result.counts)
      } else {
        // Diagnostic: if your data DOESN'T appear after login, this reason says why.
        // 'no-legacy-db' = no old PIN-named database (normal);
        // 'removed-empty-legacy-db' = an empty PIN-named leftover was cleaned up (CHA-838);
        // 'legacy-db-kept-…' = an old database was left untouched because it could
        //   not be carried over safely.
        console.log('🔐 Migration skipped:', result.reason)
      }
    } catch (err) {
      // Migration verification failed → BOTH DBs left intact. Surface, don't crash.
      console.error('⚠️ Profile migration did not complete (data preserved in both stores):', err)
    }

    // Session lives in MEMORY only (React state + the in-memory key). Nothing about
    // the PIN is persisted — the process staying alive IS the "stay logged in", and
    // the process ending IS the logout. So the raw PIN touches localStorage nowhere.
    setUserPin(pin)
    setIsLoggedIn(true)

    // Prefs are namespaced by the hashed profile id now; tell ThemeLoader to re-apply
    // THIS profile's appearance. (CHA-226)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('chaos-pin-changed'))

    // Force initialize the new user's database (deriveSession already set the
    // namespace, so no-arg resolves to this profile's encrypted DB).
    if (isDemoPin(pin)) {
      // The public demo profile (1111): seed sample data on first view, so logging in with
      // the openly-documented demo PIN always lands on a populated, mild example dataset.
      await ensureDemoSeeded().catch(console.error)
    } else {
      await initializeDatabase().catch(console.error)
    }

    // Says nothing about the PIN, not even its length (it used to print one * per character).
    console.log('🔐 Profile unlocked (encrypted).')
  }

  // 🔒 Lock: wipe the key and close the database. Everything that ends a session goes through here.
  const lock = () => {
    // Close the current DB connection BEFORE clearing the session
    closeDB()

    // Wipe the in-memory encryption key, namespace pointer, and any in-memory/legacy diagnostics.
    clearSessionKey()
    clearNamespacePointer()
    clearLastLabParserDiagnostics()
    scrubLegacyPlaintextStorage()

    setUserPin(null)
    setIsLoggedIn(false)

    // Nothing PIN-related is persisted, so there's nothing to strip from storage —
    // clearing the in-memory key + namespace pointer (above) IS the logout.

    // PIN cleared → fall back to the global/default appearance for the login screen.
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('chaos-pin-changed'))

    console.log('🚪 Logged out - key wiped, DB closed, data preserved')
  }

  // 🚪 Log out: somebody CHOSE to leave. Same as a lock, and a day count on the Android home screen
  // goes away too. The automatic background lock below only locks.
  const logout = () => {
    lock()
    hideShownCount().catch(() => console.warn('[home buttons] the day count could not be hidden'))
  }

  const switchUser = () => {
    // Quick user switching without losing any data
    logout()
  }

  // Scrub any legacy plaintext diagnostic keys left on disk by older builds.
  useEffect(() => {
    scrubLegacyPlaintextStorage()
  }, [])

  // OPTIONAL "auto-lock in background" — tightens the app-switch case. When enabled,
  // hiding the app (mobile background / desktop minimize) logs out immediately, so
  // even a quick app-switch requires the PIN to return. Off by default (the process-
  // lifecycle model already logs out on full close). NOTE for the UI: while logged
  // out, background medication/reminder notifications can't fire (no key to read the
  // schedule) — that's the tradeoff this setting makes, and the toggle must say so.
  useEffect(() => {
    if (!isLoggedIn) return
    if (getPref('chaos-auto-lock-background') !== 'true') return
    const onHide = () => { if (document.visibilityState === 'hidden') lock() }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
    // lock is stable within a render; re-subscribe only when login state flips.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn])

  const value: UserContextType = {
    userPin,
    isLoggedIn,
    login,
    logout,
    switchUser
  }

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  )
}

export function useUser() {
  const context = useContext(UserContext)
  if (context === undefined) {
    throw new Error('useUser must be used within a UserProvider')
  }
  return context
}
