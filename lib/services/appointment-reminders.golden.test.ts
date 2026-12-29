/*
 * Golden tests for Appointment Alerts pure scheduling, default-on gating,
 * legacy key dedupe, same-day fallback, and discreet wording.
 */
import {
  DISCREET_APPT_BODY,
  DISCREET_APPT_TITLE,
  buildAppointmentNotification,
  computeAppointmentFireAt,
  computeFallbackAppointmentFireAt,
  isAppointmentAlertsEnabled,
  legacyAppointmentReminderKey,
  parseClockTime,
  planAppointmentAlarms,
} from './appointment-reminder-plan'

let passed = 0
let failed = 0

function assert(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  ✅ ${name}`)
  } else {
    failed++
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

console.log('Appointment reminders goldens:')

// 1. Default-ON gating (missing keys mean ON; only explicit 'false' turns off)
assert('both keys missing (null, null) -> ON', isAppointmentAlertsEnabled(null, null) === true)
assert('master true, category missing -> ON', isAppointmentAlertsEnabled('true', null) === true)
assert('master missing, category true -> ON', isAppointmentAlertsEnabled(null, 'true') === true)
assert('explicit master false -> OFF', isAppointmentAlertsEnabled('false', 'true') === false)
assert('explicit category false -> OFF', isAppointmentAlertsEnabled('true', 'false') === false)
assert('explicit category false with null master -> OFF', isAppointmentAlertsEnabled(null, 'false') === false)

// 2. Legacy pre-1.1.2 reminder key (cancelled during sync to prevent duplicates)
assert('legacy key format matches pre-1.1.2 "appointment-<id>"', legacyAppointmentReminderKey('plan-42') === 'appointment-plan-42')

// 3. Clock time parser
assert('parses 24h "09:30"', JSON.stringify(parseClockTime('09:30')) === JSON.stringify({ hour: 9, minute: 30 }))
assert('parses 12h "2:15 PM"', JSON.stringify(parseClockTime('2:15 PM')) === JSON.stringify({ hour: 14, minute: 15 }))
assert('parses terse "8am"', JSON.stringify(parseClockTime('8am')) === JSON.stringify({ hour: 8, minute: 0 }))
assert('rejects invalid "25:00"', parseClockTime('25:00') === null)

// 4. Primary fire time computation
const dayBefore = computeAppointmentFireAt('2026-12-30', 1, '14:00')
assert(
  '1 day before fires at 9:00 AM local the prior day',
  dayBefore !== null &&
    dayBefore.getFullYear() === 2026 &&
    dayBefore.getMonth() === 11 &&
    dayBefore.getDate() === 29 &&
    dayBefore.getHours() === 9 &&
    dayBefore.getMinutes() === 0,
  dayBefore?.toString()
)

const sameDayAfternoon = computeAppointmentFireAt('2026-12-30', 0, '14:30')
assert(
  'same-day afternoon appointment fires at 9:00 AM local',
  sameDayAfternoon !== null && sameDayAfternoon.getDate() === 30 && sameDayAfternoon.getHours() === 9
)

const sameDayEarly = computeAppointmentFireAt('2026-12-30', 0, '8:30 AM')
assert(
  'same-day 8:30 AM appointment fires 1 hour earlier (7:30 AM) instead of after the visit',
  sameDayEarly !== null &&
    sameDayEarly.getDate() === 30 &&
    sameDayEarly.getHours() === 7 &&
    sameDayEarly.getMinutes() === 30,
  sameDayEarly?.toString()
)

assert('invalid calendar date (2026-02-30) returns null', computeAppointmentFireAt('2026-02-30', 1) === null)
assert('blank date returns null', computeAppointmentFireAt('', 1) === null)

// 5. Fallback when booked late (updatedAt > primary 9 AM) vs. already-fired reminder
const booked2pmDate = new Date(2026, 11, 29, 14, 0, 0, 0)
const booked2pm = booked2pmDate.getTime()
const tomorrowTimed = planAppointmentAlarms(
  [
    {
      id: 'tmrw-timed',
      providerName: 'Dr. Example',
      appointmentDate: '2026-12-30',
      appointmentTime: '11:00 AM',
      reminderEnabled: true,
      reminderDays: 1,
      updatedAt: booked2pmDate.toISOString(),
    },
  ],
  booked2pm,
  false
)
assert(
  'booked late -> one, an hour before (2 PM for tomorrow 11 AM -> 10 AM tomorrow with "today")',
  tomorrowTimed.length === 1 &&
    tomorrowTimed[0].usedFallback === true &&
    tomorrowTimed[0].fireAt.getDate() === 30 &&
    tomorrowTimed[0].fireAt.getHours() === 10 &&
    tomorrowTimed[0].fireAt.getMinutes() === 0 &&
    tomorrowTimed[0].body.includes('today') &&
    !tomorrowTimed[0].body.includes('tomorrow'),
  JSON.stringify(tomorrowTimed)
)

const bookedWeekEarlier = new Date(2026, 11, 20, 10, 0, 0, 0).toISOString()
const openedDayOfVisit = new Date(2026, 11, 30, 8, 0, 0, 0).getTime()
const alreadyFired = planAppointmentAlarms(
  [
    {
      id: 'already-fired',
      providerName: 'Dr. Example',
      appointmentDate: '2026-12-30',
      appointmentTime: '11:00 AM',
      reminderEnabled: true,
      reminderDays: 1,
      updatedAt: bookedWeekEarlier,
    },
  ],
  openedDayOfVisit,
  false
)
assert(
  'reminder already fired yesterday, app opened today -> nothing new',
  alreadyFired.length === 0,
  JSON.stringify(alreadyFired)
)

const tomorrowUntimed = planAppointmentAlarms(
  [
    {
      id: 'tmrw-untimed',
      providerName: 'Dr. Example',
      appointmentDate: '2026-12-30',
      appointmentTime: '',
      reminderEnabled: true,
      reminderDays: 1,
      updatedAt: booked2pmDate.toISOString(),
    },
  ],
  booked2pm,
  false
)
assert(
  'booked late without time (2 PM for tomorrow) -> 9 AM tomorrow with "today" wording',
  tomorrowUntimed.length === 1 &&
    tomorrowUntimed[0].usedFallback === true &&
    tomorrowUntimed[0].fireAt.getDate() === 30 &&
    tomorrowUntimed[0].fireAt.getHours() === 9 &&
    tomorrowUntimed[0].body.includes('today'),
  JSON.stringify(tomorrowUntimed)
)

const untimedFallback = computeFallbackAppointmentFireAt('2026-12-30', undefined)
assert(
  'computeFallbackAppointmentFireAt without time returns 9:00 AM on visit day',
  untimedFallback !== null && untimedFallback.getDate() === 30 && untimedFallback.getHours() === 9
)

// 6. Discreet vs standard wording
const standard = buildAppointmentNotification(
  { providerName: 'Dr. Example', appointmentTime: '10:00 AM', reminderDays: 1 },
  false
)
assert('standard title includes provider name', standard.title.includes('Dr. Example'))
assert('standard body includes tomorrow and time', standard.body.includes('tomorrow') && standard.body.includes('10:00 AM'))

const discreet = buildAppointmentNotification(
  { providerName: 'Dr. Example', appointmentTime: '10:00 AM', reminderDays: 1 },
  true
)
assert(
  'discreet mode strips provider name and medical wording completely',
  discreet.title === DISCREET_APPT_TITLE &&
    discreet.body === DISCREET_APPT_BODY &&
    !discreet.title.includes('Dr. Example') &&
    !discreet.body.toLowerCase().includes('appointment')
)

// 7. Plan filtering
const nowMs = new Date(2026, 11, 29, 8, 0, 0, 0).getTime()
const planned = planAppointmentAlarms(
  [
    {
      id: 'past',
      providerName: 'Past Clinic',
      appointmentDate: '2026-12-28',
      appointmentTime: '10:00 AM',
      reminderEnabled: true,
      reminderDays: 1,
    },
    {
      id: 'disabled',
      providerName: 'Off Clinic',
      appointmentDate: '2026-12-31',
      appointmentTime: '10:00 AM',
      reminderEnabled: false,
      reminderDays: 1,
    },
    {
      id: 'future-1',
      providerName: 'Future Clinic',
      appointmentDate: '2026-12-30',
      appointmentTime: '10:00 AM',
      reminderEnabled: true,
      reminderDays: 1,
    },
  ],
  nowMs,
  false
)
assert('plans only enabled future alarms (1 of 3)', planned.length === 1 && planned[0].planId === 'future-1')

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
