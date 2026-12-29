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
}

export interface PlannedAppointmentAlarm {
  planId: string
  fireAt: Date
  title: string
  body: string
}

export const DISCREET_APPT_TITLE = 'Gentle reminder 💜'
export const DISCREET_APPT_BODY =
  'You have an upcoming item on your schedule. Open Chaos Command when you are ready.'

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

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

/**
 * Compute the local fire time for an appointment alert:
 * - Default: 9:00 AM local time, `reminderDays` before `appointmentDate`.
 * - Same-day early-morning safeguard: when `reminderDays === 0` and
 *   `appointmentTime` is before 9:00 AM (e.g. an 8:00 AM appointment), fire
 *   1 hour before the appointment (clamped at 00:00) so the alert arrives
 *   BEFORE the visit rather than after it.
 * - Returns null if `appointmentDate` is missing or not a real YYYY-MM-DD date.
 */
export function computeAppointmentFireAt(
  appointmentDate: string,
  reminderDays: number,
  appointmentTime?: string,
): Date | null {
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

  const daysBefore = Number.isFinite(reminderDays) ? Math.max(0, Math.floor(reminderDays)) : 0
  probe.setDate(probe.getDate() - daysBefore)

  if (daysBefore === 0) {
    const hm = parseClockTime(appointmentTime)
    if (hm && (hm.hour < 9 || (hm.hour === 9 && hm.minute === 0))) {
      const targetHour = Math.max(0, hm.hour - 1)
      probe.setHours(targetHour, hm.minute, 0, 0)
    }
  }

  return probe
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
 * Skips disabled reminders, invalid dates, and alarms whose fire time is <= nowMs.
 */
export function planAppointmentAlarms(
  plans: readonly AppointmentAlertInput[],
  nowMs: number,
  discreet: boolean,
): PlannedAppointmentAlarm[] {
  const out: PlannedAppointmentAlarm[] = []
  for (const plan of plans) {
    if (!plan.reminderEnabled) continue
    const fireAt = computeAppointmentFireAt(
      plan.appointmentDate,
      plan.reminderDays,
      plan.appointmentTime,
    )
    if (!fireAt || fireAt.getTime() <= nowMs) continue
    const { title, body } = buildAppointmentNotification(plan, discreet)
    out.push({ planId: plan.id, fireAt, title, body })
  }
  out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime())
  return out
}
