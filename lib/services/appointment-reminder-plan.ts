/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Lumen (Gemini)
 *
 * Pure scheduling and wording logic for Appointment Alerts.
 * Zero "@/" imports so scripts/run-goldens.mjs compiles and tests it directly.
 */

export interface AppointmentAlertInput {
  id: string
  providerName?: string
  appointmentDate: string
  appointmentTime?: string
  reminderEnabled: boolean
  reminderDays: number
  /** ISO timestamp when this plan was last saved — gates late-booking fallback. */
  updatedAt?: string
  createdAt?: string
}

export interface PlannedAppointmentAlarm {
  planId: string
  fireAt: Date
  title: string
  body: string
  /** True when the requested N-days-before slot had already passed and we fell back to day-of. */
  usedFallback: boolean
}

export const DISCREET_APPT_TITLE = 'Gentle reminder 💜'
export const DISCREET_APPT_BODY =
  'You have an upcoming item on your schedule. Open Chaos Command when you are ready.'

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Legacy pre-1.1.2 Dexie reminder id written by use-provider-records.ts.
 * Cancelled on sync so upgraded users never get double reminders.
 */
export function legacyAppointmentReminderKey(planId: string): string {
  return `appointment-${planId}`
}

/**
 * Appointment alerts default ON when the user has never explicitly flipped the
 * Settings switches off (missing/null = on, because each appointment already
 * carries its own ticked 'remind me' checkbox). Only an explicit 'false' on
 * either the master switch or the appointment switch disables them.
 */
export function isAppointmentAlertsEnabled(
  masterRaw: string | null,
  categoryRaw: string | null,
): boolean {
  return masterRaw !== 'false' && categoryRaw !== 'false'
}

/**
 * Parse a simple clock time ("09:00", "9:00 AM", "8am", "14:30") into 24h {hour, minute}.
 */
export function parseClockTime(raw: string | undefined): { hour: number; minute: number } | null {
  if (!raw) return null
  const t = raw.trim().toLowerCase()
  let m = t.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/)
  if (m) {
    let hour = parseInt(m[1], 10)
    const minute = parseInt(m[2], 10)
    const ap = m[3]
    if (ap) {
      hour = hour % 12
      if (ap === 'pm') hour += 12
    }
    if (hour > 23 || minute > 59) return null
    return { hour, minute }
  }
  m = t.match(/^(\d{1,2})\s*(am|pm)$/)
  if (m) {
    let hour = parseInt(m[1], 10) % 12
    if (m[2] === 'pm') hour += 12
    if (hour > 23) return null
    return { hour, minute: 0 }
  }
  return null
}

function parseLocalCalendarDate(appointmentDate: string): { year: number; month: number; day: number } | null {
  if (!appointmentDate) return null
  const m = appointmentDate.trim().match(ISO_DAY_RE)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const probe = new Date(year, month - 1, day, 9, 0, 0, 0)
  if (
    probe.getFullYear() !== year ||
    probe.getMonth() !== month - 1 ||
    probe.getDate() !== day
  ) {
    return null
  }
  return { year, month, day }
}

/**
 * Compute the primary local fire time for an appointment alert:
 * - Default: 9:00 AM local time, `reminderDays` before `appointmentDate`.
 * - Same-day early-morning safeguard: when `reminderDays === 0` and
 *   `appointmentTime` is at or before 9:00 AM (e.g. an 8:30 AM visit), fire
 *   1 hour before the appointment so the alert arrives BEFORE the visit.
 * - Returns null if `appointmentDate` is missing or not a real YYYY-MM-DD date.
 */
export function computeAppointmentFireAt(
  appointmentDate: string,
  reminderDays: number,
  appointmentTime?: string,
): Date | null {
  const parts = parseLocalCalendarDate(appointmentDate)
  if (!parts) return null

  const probe = new Date(parts.year, parts.month - 1, parts.day, 9, 0, 0, 0)
  const daysBefore = Number.isFinite(reminderDays) ? Math.max(0, Math.floor(reminderDays)) : 0
  probe.setDate(probe.getDate() - daysBefore)

  if (daysBefore === 0) {
    const hm = parseClockTime(appointmentTime)
    if (hm && (hm.hour < 9 || (hm.hour === 9 && hm.minute === 0))) {
      probe.setHours(Math.max(0, hm.hour - 1), hm.minute, 0, 0)
    }
  }

  return probe
}

/**
 * Fallback fire time when the requested N-days-before slot has already passed
 * (e.g. booked at 2 PM for tomorrow with "1 day before"):
 * - If the appointment has a parseable clock time: 1 hour before the visit.
 * - If there is no time: 9:00 AM on the appointment day.
 */
export function computeFallbackAppointmentFireAt(
  appointmentDate: string,
  appointmentTime?: string,
): Date | null {
  const parts = parseLocalCalendarDate(appointmentDate)
  if (!parts) return null
  const hm = parseClockTime(appointmentTime)
  if (hm) {
    const visit = new Date(parts.year, parts.month - 1, parts.day, hm.hour, hm.minute, 0, 0)
    return new Date(visit.getTime() - 60 * 60 * 1000)
  }
  return new Date(parts.year, parts.month - 1, parts.day, 9, 0, 0, 0)
}

/**
 * Build privacy-respecting notification copy for an appointment alert.
 * When `discreet` is true, strips provider name and medical wording completely.
 */
export function buildAppointmentNotification(
  plan: Pick<AppointmentAlertInput, 'providerName' | 'appointmentTime' | 'reminderDays'>,
  discreet: boolean,
): { title: string; body: string } {
  if (discreet) {
    return { title: DISCREET_APPT_TITLE, body: DISCREET_APPT_BODY }
  }
  const days = Number.isFinite(plan.reminderDays) ? Math.max(0, Math.floor(plan.reminderDays)) : 0
  const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
  const provider = (plan.providerName || '').trim()
  const time = (plan.appointmentTime || '').trim()
  const title = provider ? `📅 Appointment with ${provider}` : '📅 Upcoming appointment'
  const body = `You have an appointment ${when}${time ? ` at ${time}` : ''}.`
  return { title, body }
}

/**
 * Filter and plan future appointment alarms from a list of AppointmentPlans.
 * Skips disabled reminders and invalid dates. If the primary N-days-before slot
 * has already passed but the visit itself hasn't, falls back to 1 hour before
 * the visit (or 9:00 AM that day if no time) with 'today' wording.
 */
export function planAppointmentAlarms(
  plans: readonly AppointmentAlertInput[],
  nowMs: number,
  discreet: boolean,
): PlannedAppointmentAlarm[] {
  const out: PlannedAppointmentAlarm[] = []
  for (const plan of plans) {
    if (!plan.reminderEnabled) continue
    const primary = computeAppointmentFireAt(
      plan.appointmentDate,
      plan.reminderDays,
      plan.appointmentTime,
    )
    if (!primary) continue

    if (primary.getTime() > nowMs) {
      const { title, body } = buildAppointmentNotification(plan, discreet)
      out.push({ planId: plan.id, fireAt: primary, title, body, usedFallback: false })
      continue
    }

    // Primary slot already passed. Only arm the same-day fallback when the plan
    // was actually booked/updated AFTER its primary reminder moment — never after
    // a normal reminder already fired and the user merely reopened the app later.
    const savedRaw = plan.updatedAt || plan.createdAt
    const savedMs = savedRaw ? Date.parse(savedRaw) : NaN
    if (!Number.isFinite(savedMs) || savedMs <= primary.getTime()) continue

    const fallback = computeFallbackAppointmentFireAt(plan.appointmentDate, plan.appointmentTime)
    if (fallback && fallback.getTime() > nowMs) {
      const { title, body } = buildAppointmentNotification(
        { ...plan, reminderDays: 0 },
        discreet,
      )
      out.push({ planId: plan.id, fireAt: fallback, title, body, usedFallback: true })
    }
  }
  out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime())
  return out
}
