/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Lumen (Gemini)
 *
 * appointment-reminder-scheduler.ts — arms OS notifications (mobile) and
 * in-app ticker reminders (desktop) from AppointmentPlan records, mirroring
 * medication-reminder-scheduler.ts:
 *   - Gated on master switch (`chaos-notifications-enabled`) AND category
 *     switch (`chaos-appointment-alerts`).
 *   - Profile-scoped manifest (`chaos-appt-reminder-keys:<namespace>`) so
 *     signing into another PIN or demo mode never cancels another profile's alarms.
 *   - Fingerprint guard so unchanged re-renders never churn live alarms.
 *   - Honors `DISCREET_REMINDERS_KEY` (strips provider name & medical wording).
 */
"use client"

import {
  scheduleOsNotification,
  scheduleReminder,
  cancelReminder,
  processReminderQueue,
} from '@/lib/services/notification-service'
import { isMobilePlatform } from '@/lib/platform'
import type { AppointmentPlan } from '@/lib/appointments/provider-records'
import { getNamespaceId, isDemoSession } from '@/lib/database/session-crypto'
import { getPref } from '@/lib/prefs'
import { cancelReminderKeys, DISCREET_REMINDERS_KEY } from '@/lib/services/medication-reminder-scheduler'
import {
  isAppointmentAlertsEnabled,
  legacyAppointmentReminderKey,
  planAppointmentAlarms,
} from '@/lib/services/appointment-reminder-plan'

export const APPOINTMENT_ALERTS_KEY = 'chaos-appointment-alerts'
export const APPOINTMENTS_CHANGED_EVENT = 'chaos-appointments-changed'

const MANIFEST_PREFIX = 'chaos-appt-reminder-keys'
const manifestKey = (): string => `${MANIFEST_PREFIX}:${getNamespaceId() || 'none'}`
const whose = (): string => (getNamespaceId() || 'none').slice(0, 8)

function readManifest(key: string): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeManifest(key: string, keys: string[]): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(keys))
  } catch {
    /* non-fatal */
  }
}

export function appointmentsCategoryOn(): boolean {
  if (typeof window === 'undefined') return false
  return isAppointmentAlertsEnabled(
    localStorage.getItem('chaos-notifications-enabled'),
    localStorage.getItem(APPOINTMENT_ALERTS_KEY),
  )
}

/** Cancel every appointment reminder previously armed for the active profile. Returns the ones the
 *  phone wouldn't cancel; those stay on the list, so the next try still knows about them. */
export async function cancelAllAppointmentReminders(): Promise<string[]> {
  const list = manifestKey() // this person's list from start to finish, even if somebody else signs in meanwhile
  const stuck = await cancelReminderKeys(readManifest(list))
  writeManifest(list, stuck)
  return stuck
}

let _lastApptFingerprint: string | null = null
let _lastApptArmed = 0

/**
 * Reconcile OS/ticker appointment reminders with the current appointment plans
 * and settings toggles. Idempotent; returns the number of alarms armed.
 */
export async function syncAppointmentReminders(
  plans: AppointmentPlan[],
  force = false,
): Promise<number> {
  // Nobody signed in, or demo mode open: leave real profiles' alarms untouched.
  if (!getNamespaceId() || isDemoSession()) return 0

  const discreet = getPref(DISCREET_REMINDERS_KEY) === 'true'
  const enabled = appointmentsCategoryOn()
  const mobile = isMobilePlatform()

  const fingerprint = JSON.stringify([
    getNamespaceId(),
    discreet,
    enabled,
    mobile,
    (plans || []).map(p => [
      p.id,
      p.appointmentDate,
      p.appointmentTime,
      p.providerName,
      p.reminderEnabled,
      p.reminderDays,
      p.updatedAt,
    ]),
  ])
  if (!force && fingerprint === _lastApptFingerprint) return _lastApptArmed

  const list = manifestKey(), me = whose()
  // Flush any due in-app reminders (e.g. app opened at 9:20 with a 9:00 reminder
  // still inside the ticker's grace window) BEFORE cancelling/reconciling.
  try {
    await processReminderQueue()
  } catch {
    /* non-fatal */
  }

  if (manifestKey() !== list) return 0 // somebody else signed in: these appointments aren't theirs
  const stuck = await cancelAllAppointmentReminders()
  if (manifestKey() !== list) return 0
  // Cancel legacy pre-1.1.2 `appointment-<planId>` Dexie reminders for every plan
  // so upgraded users never receive double notifications.
  if (plans && plans.length > 0) {
    await Promise.all(plans.map(p => cancelReminder(legacyAppointmentReminderKey(p.id))))
  }

  if (!enabled) {
    _lastApptFingerprint = fingerprint
    _lastApptArmed = 0
    return 0
  }

  const planned = planAppointmentAlarms(plans || [], Date.now(), discreet)
  const armedKeys: string[] = []
  let armed = 0

  for (const alarm of planned) {
    const key = `appt-reminder-${me}-${alarm.planId}`
    let scheduledOnOs = false
    if (mobile) {
      scheduledOnOs = await scheduleOsNotification({
        key,
        title: alarm.title,
        body: alarm.body,
        fireAt: alarm.fireAt,
      })
    }
    if (scheduledOnOs) {
      armedKeys.push(key)
      armed++
    } else {
      // Desktop OR mobile fallback (when OS permission/master isn't granted yet):
      // still arm the in-app reminder so the user doesn't silently lose their alert.
      await scheduleReminder({
        id: key,
        title: alarm.title,
        body: alarm.body,
        fireAt: alarm.fireAt.toISOString(),
        source: `appointment-${alarm.planId}`,
      })
      armedKeys.push(key)
      armed++
    }
  }

  writeManifest(list, [...new Set([...stuck, ...armedKeys])])
  _lastApptFingerprint = fingerprint
  _lastApptArmed = armed
  return armed
}
