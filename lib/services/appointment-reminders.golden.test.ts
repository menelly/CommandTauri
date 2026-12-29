/*
 * Golden tests for Appointment Alerts pure scheduling & discreet wording logic.
 */
import {
  DISCREET_APPT_BODY,
  DISCREET_APPT_TITLE,
  buildAppointmentNotification,
  computeAppointmentFireAt,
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

// 1. Clock time parser
assert('parses 24h "09:30"', JSON.stringify(parseClockTime('09:30')) === JSON.stringify({ hour: 9, minute: 30 }))
assert('parses 12h "2:15 PM"', JSON.stringify(parseClockTime('2:15 PM')) === JSON.stringify({ hour: 14, minute: 15 }))
assert('parses terse "8am"', JSON.stringify(parseClockTime('8am')) === JSON.stringify({ hour: 8, minute: 0 }))
assert('rejects invalid "25:00"', parseClockTime('25:00') === null)

// 2. Fire time computation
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

// 3. Discreet vs standard wording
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

// 4. Plan filtering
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
