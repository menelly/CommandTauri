/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔎 WHAT DID THIS PERSON ACTUALLY SAY? One answer, used by the doctor's printout and the
 * pattern engine both.
 *
 * Poctobot's audit (2026-12-24) found the printout saying "Syncope: 0" when somebody had ticked
 * that they fainted, because the faint could be written down in two places and the report only
 * looked in one. The same thing had happened to blood in urine, EpiPens and ER trips. So each
 * question is asked here ONCE, and it looks everywhere the app lets a person put the answer.
 *
 * Two rules:
 *   1. If they said it anywhere, it counts.
 *   2. If they didn't answer, that is silence. It is never a zero.
 *
 * PURE: its one import is the pure date helper, so the golden suite compiles it as-is.
 */

import { formatDateForStorage, storedDay } from '../utils/local-day'

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' && v ? [v] : []
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null

/** The average, or null when there is nothing to average. (0 would be a claim.) */
export const meanOrNull = (a: number[]): number | null =>
  a.length ? a.reduce((x, y) => x + y, 0) / a.length : null

// ─── ❤️ Fainting ────────────────────────────────────────────────────────────
/** A full faint, however it was logged. "Pre-syncope (near-faint)" is not one.
 *  If the person answered "No, I stayed awake", that wins over the event type and the ticks. */
export const isSyncope = (e: any): boolean =>
  !!e && e.locOccurred !== false && (e.episodeType === 'syncope' || !!e.locOccurred || (num(e.locDurationMin) ?? 0) > 0 || list(e.symptoms).some(s => /^syncope\b/i.test(s.trim())))

const minutesOut = (m: number): string => m < 1 ? `about ${Math.round(m * 60)} seconds` : `about ${m} minute${m === 1 ? '' : 's'}`

// "Unknown" is left out on purpose: it tells a doctor nothing
const FAINT_POSITION: Record<string, string> = {
  standing: 'while standing', sitting: 'while sitting', lying: 'while lying down',
  transitioning: 'while changing position', sleep: 'during sleep', exertion: 'during exertion',
}

/**
 * One faint, told the way a cardiologist asks about it: how long, doing what, any warning,
 * did anyone see, did you get hurt. Only says what was filled in. A blank stays blank.
 */
export const describeFaint = (e: any): string => {
  if (!isSyncope(e)) return ''
  const out: string[] = []
  const mins = num(e.locDurationMin)
  if (mins !== null && mins > 0) out.push(`unconscious ${minutesOut(mins)}`)
  const position = FAINT_POSITION[e.positionAtOnset]
  if (position) out.push(`started ${position}`)
  const warning = list(e.prodromeSymptoms)
  const felt = warning.filter(w => w !== 'No Warning')
  if (felt.length) out.push(`warning signs: ${felt.join(', ').toLowerCase()}`)
  else if (warning.length) out.push('no warning')
  if (e.locWitnessed === true) out.push('someone saw it')
  if (e.locWitnessed === false) out.push('nobody saw it')
  if (typeof e.locInjury === 'string' && e.locInjury.trim()) out.push(`hurt: ${e.locInjury.trim()}`)
  return out.join('; ')
}

// ─── 🤯 Head pain: rescue vs preventive ─────────────────────────────────────
/** Medicines taken on a schedule to have FEWER headaches, not because of today's. */
const HEAD_PAIN_PREVENTIVES = new Set(['atogepant', 'cgrp-injectable', 'preventive-medication'])
export const isHeadPainPreventive = (id: string): boolean => HEAD_PAIN_PREVENTIVES.has(id)

/** The medicines taken FOR this headache. Older entries mixed the monthly shot in with these. */
export const headPainRescueMeds = (e: any): string[] =>
  list(e?.rescueMedicationsTaken).filter(m => !isHeadPainPreventive(m))

/**
 * Did this headache need more than one rescue dose? The form ticks "redosed" by itself once it
 * sees two medicines, so on older entries that tick can come from one rescue plus a shot day.
 * We only trust the tick when the preventives can't have caused it.
 */
export const isMultiRescue = (e: any): boolean => {
  if (!e) return false
  if (headPainRescueMeds(e).length >= 2) return true
  return !!e.rescueRedosed && list(e.rescueMedicationsTaken).length < 2
}

// ─── 🚽 Blood in urine ──────────────────────────────────────────────────────
/** The checkbox OR the "🚨 Blood in urine" choice in the dropdown. */
export const hasBloodInUrine = (e: any): boolean => !!e && (!!e.bloodInUrine || e.urinaryType === 'blood')

// ─── 💉 EpiPens and emergency care: a chip and a checkbox for the same thing ─
const treatmentsOf = (e: any): string[] => [...list(e?.treatmentGiven), ...list(e?.treatmentApplied), ...list(e?.treatments)]
export const usedEpinephrine = (e: any): boolean =>
  !!e && (!!e.epipenUsed || !!e.epinephrineGiven || treatmentsOf(e).some(x => /epipen|epinephrine/i.test(x)))
/** The skin tracker has one chip for "ER / urgent care", so the report says both beside this number. */
export const neededEmergencyCare = (e: any): boolean =>
  !!e && (!!e.erVisitRequired || !!e.erVisit || !!e.emergencyServicesCalled ||
    treatmentsOf(e).some(x => /^emergency room|^called 911|^er\b/i.test(x.trim())))
export const isAnaphylaxis = (e: any): boolean =>
  !!e && (e.episodeType === 'severe-anaphylaxis' || usedEpinephrine(e))

// ─── 🦵 Cauda equina needs a back in it ─────────────────────────────────────
/** Same rule as the live warning in the pain form (pain-constants.ts). */
export const isCaudaEquinaPattern = (e: any): boolean => {
  const where = [...list(e?.painLocations), ...list(e?.painLocation)]
  return where.some(l => /back|tailbone/i.test(l)) && !!(e.legWeakness || e.bowelBladderChanges || e.saddleAnesthesia)
}

// ─── 🏃 Energy before and after moving ──────────────────────────────────────
/**
 * The movement form used to start both sliders at 5 and save them untouched. So 5 and 5 can't be
 * told apart from "never answered", and counting it would tell a doctor "activity cost nothing".
 */
export function movementEnergy(entries: any[]): { rated: number; dropped: number; before: number | null; after: number | null; untouched: number } {
  const before: number[] = [], after: number[] = []
  let dropped = 0, untouched = 0
  for (const e of entries) {
    const b = num(e?.energyBefore), a = num(e?.energyAfter)
    if (b === null || a === null || b < 1 || a < 1) continue
    if (b === 5 && a === 5) { untouched++; continue }
    before.push(b); after.push(a)
    if (a < b) dropped++
  }
  return { rated: before.length, dropped, before: meanOrNull(before), after: meanOrNull(after), untouched }
}

/**
 * 😮‍💨 The crash comes a day or two LATER (Ren, 2026-12-24), so look there. For every day with a
 * morning energy number, did either of the next two mornings start lower? Counted separately for
 * days with movement and days without, because energy goes up and down anyway, and only the
 * difference between the two means something.
 */
export function energyAfterMovement(movementDays: string[], mornings: { date: string; spoons: number }[]) {
  const moved = new Set(movementDays), byDay = new Map(mornings.filter(m => m.date && m.spoons > 0).map(m => [m.date, m.spoons]))
  const after = (day: string, by: number): number | undefined => {
    const d = storedDay(day)
    d.setDate(d.getDate() + by)
    return byDay.get(formatDateForStorage(d))
  }
  const out = { movement: { days: 0, lower: 0 }, rest: { days: 0, lower: 0 } }
  for (const [day, spoons] of byDay) {
    const next = [after(day, 1), after(day, 2)].filter((v): v is number => v !== undefined)
    if (!next.length) continue
    const side = moved.has(day) ? out.movement : out.rest
    side.days++
    if (Math.min(...next) < spoons) side.lower++
  }
  return out
}

// ─── 💊 When a medicine is taken ────────────────────────────────────────────
/** The real dose times, plus the optional note. (The report used to print only the note.) */
export const medScheduleParts = (m: any): { times: string[]; note: string } => ({
  times: list(m?.reminderTimes),
  note: typeof m?.time === 'string' ? m.time.trim() : '',
})

// ─── 💼 Missed work and disability records ──────────────────────────────────
/** Each record is saved in its own row ("missed-work-<id>"), so match the start of the name. */
export const isMissedWorkRow = (sub: string): boolean => sub === 'missed-work' || sub.startsWith('missed-work-')
export const isEmploymentRow = (sub: string): boolean => sub === 'employment-history' || sub.startsWith('employment-history-')
export const isDisabilityRow = (sub: string): boolean => sub === 'disability-applications' || sub.startsWith('disability-application-')

// ─── 🩸 Diabetes ────────────────────────────────────────────────────────────
export interface GlucoseFacts {
  readings: number
  min: number | null
  max: number | null
  mean: number | null
  below70: number
  below54: number
  above180: number
  above250: number
  /** Every reading under 70, newest first. The number itself is what a doctor can use. */
  lows: { date: string; time: string; value: number }[]
  carbEntries: number
  carbTotal: number
  /** Carbs taken to bring a low back up, kept apart from food. */
  lowTreatments: number
  lowTreatmentCarbs: number
  insulin: { type: string; doses: number; units: number }[]
  ketones: { date: string; value: number }[]
  days: number
}

export function glucoseFacts(entries: any[]): GlucoseFacts {
  const values: number[] = []
  const lows: GlucoseFacts['lows'] = []
  const ketones: GlucoseFacts['ketones'] = []
  const insulin = new Map<string, { type: string; doses: number; units: number }>()
  const days = new Set<string>()
  let carbEntries = 0, carbTotal = 0, lowTreatments = 0, lowTreatmentCarbs = 0
  for (const e of entries) {
    if (!e) continue
    const date = String(e.entry_date || e._date || e.date || '')
    if (date) days.add(date)
    const g = num(e.blood_glucose)
    // No "that can't be right" filter, on purpose: real readings from real people look impossible.
    if (g !== null && g > 0) {
      values.push(g)
      if (g < 70) lows.push({ date, time: String(e.entry_time || ''), value: g })
    }
    const k = num(e.ketones)
    if (k !== null) ketones.push({ date, value: k })
    const c = num(e.carbs)
    if (e.treated_low === true) { lowTreatments++; lowTreatmentCarbs += c ?? 0 }
    else if (c !== null && c > 0) { carbEntries++; carbTotal += c }
    const units = num(e.insulin_amount)
    if (units !== null && units > 0) {
      const type = String(e.insulin_type || 'type not recorded')
      const row = insulin.get(type) || { type, doses: 0, units: 0 }
      row.doses++; row.units += units
      insulin.set(type, row)
    }
  }
  lows.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`))
  return {
    readings: values.length,
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    mean: meanOrNull(values),
    below70: values.filter(v => v < 70).length,
    below54: values.filter(v => v < 54).length,
    above180: values.filter(v => v > 180).length,
    above250: values.filter(v => v > 250).length,
    lows,
    carbEntries, carbTotal, lowTreatments, lowTreatmentCarbs,
    insulin: [...insulin.values()].sort((a, b) => b.units - a.units),
    ketones,
    days: days.size,
  }
}

// ─── 📈 Glucose from a sensor (its own drawer: health / glucose-sensor, one row per day) ─
/** [minute of the day, mg/dL] and 'lo' / 'hi' when the sensor only said "Low" or "High". */
export type SensorPoint = [number, number] | [number, number, 'lo' | 'hi']
export interface SensorFacts {
  days: number
  readings: number
  sources: string[]
  mean: number
  /** Percent of readings, to one decimal. They add up to the whole day the way an endo reads it. */
  below54: number
  from54to69: number
  inRange: number
  from181to250: number
  above250: number
  /** Times the sensor said "Low" / "High" instead of a number. */
  saidLow: number
  saidHigh: number
  lowest: number | null
  highest: number | null
}
/**
 * Two sources on one day are usually the SAME sensor arriving twice (a Dexcom file plus Nightscout),
 * so each day uses whichever one has more readings instead of counting everything double.
 */
export function sensorFacts(rows: { date: string; content: any }[]): SensorFacts | null {
  const points: SensorPoint[] = []
  const used = new Set<string>(), days = new Set<string>()
  for (const row of rows) {
    let c = row.content
    if (typeof c === 'string') { try { c = JSON.parse(c) } catch { continue } }
    const all = Object.entries((c?.sources || {}) as Record<string, SensorPoint[]>)
      .filter(([, p]) => Array.isArray(p) && p.length).sort((a, b) => b[1].length - a[1].length)
    if (!all.length) continue
    used.add(all[0][0]); days.add(row.date)
    points.push(...all[0][1].filter(p => Array.isArray(p) && num(p[1]) !== null))
  }
  if (!points.length) return null
  const share = (test: (p: SensorPoint) => boolean) => Math.round(points.filter(test).length / points.length * 1000) / 10
  // "Low" means under what the sensor can measure (40), so it always belongs in the lowest band
  const lo = (p: SensorPoint) => p[2] === 'lo', hi = (p: SensorPoint) => p[2] === 'hi'
  const numbers = points.filter(p => !lo(p) && !hi(p)).map(p => p[1])
  return {
    days: days.size, readings: points.length, sources: [...used],
    mean: meanOrNull(points.map(p => p[1]))!,
    below54: share(p => lo(p) || (!hi(p) && p[1] < 54)),
    from54to69: share(p => !lo(p) && !hi(p) && p[1] >= 54 && p[1] < 70),
    inRange: share(p => !lo(p) && !hi(p) && p[1] >= 70 && p[1] <= 180),
    from181to250: share(p => !lo(p) && !hi(p) && p[1] > 180 && p[1] <= 250),
    above250: share(p => hi(p) || (!lo(p) && p[1] > 250)),
    saidLow: points.filter(lo).length, saidHigh: points.filter(hi).length,
    lowest: numbers.length ? Math.min(...numbers) : null, highest: numbers.length ? Math.max(...numbers) : null,
  }
}

// ─── 📋 Trackers that never had a section of their own ──────────────────────
/**
 * num    a measurement        → "TSH: latest 2.1 on 2026-12-01, range 2.1 to 6.4 (3 recorded)"
 * yes    a ticked box         → "Also marked: Fever (2)". Never prints a zero: unticked is not "no".
 * tally  a choice or a list   → "Symptoms: fatigue (4), hair loss (2)"
 */
export interface ReportField { field: string; label: string; kind: 'num' | 'yes' | 'tally'; ignore?: (string | number)[]; oldName?: string }
export interface ReportSpec { key: string; title: string; unit: string; units: string; fields: ReportField[]; note?: string }

const n = (field: string, label: string, ignore?: (string | number)[]): ReportField => ({ field, label, kind: 'num', ignore })
const y = (field: string, label: string): ReportField => ({ field, label, kind: 'yes' })
const t = (field: string, label: string, ignore?: string[]): ReportField => ({ field, label, kind: 'tally', ignore })

const TYPED_LABS = 'Lab values are as typed in by the patient. Units and reference ranges are on the original lab report.'

export const EXTRA_SECTIONS: ReportSpec[] = [
  {
    key: 'pulse-oximetry', title: 'Pulse Oximetry', unit: 'entry', units: 'entries',
    fields: [
      n('spo2', 'SpO2 (%)'), n('pulse', 'Pulse (bpm)'),
      n('spo2Min', 'Lowest SpO2 in a recorded session (%)'), n('spo2PctUnder90', 'Share of session under 90% (%)'),
      n('desat4PerHour', '4% desaturations per hour'), n('desat3PerHour', '3% desaturations per hour'),
      n('pulseMin', 'Lowest pulse in a session (bpm)'), n('pulseMax', 'Highest pulse in a session (bpm)'),
      t('device', 'Device'),
    ],
  },
  {
    key: 'thyroid', title: 'Thyroid', unit: 'entry', units: 'entries', note: TYPED_LABS,
    fields: [
      n('tsh', 'TSH'), n('freeT4', 'Free T4'), n('freeT3', 'Free T3'), n('tpoAntibodies', 'TPO antibodies'), n('trab', 'TRAb'),
      t('medName', 'Medication logged'), n('severity', 'Symptom burden (of 10)'),
      t('hypoSymptoms', 'Low-thyroid symptoms'), t('hyperSymptoms', 'High-thyroid symptoms'),
      y('recentDoseChange', 'Recent dose change'), y('feverPresent', 'Fever'), y('confusionAgitation', 'Confusion or agitation'),
      y('extremeColdDrowsy', 'Extreme cold with drowsiness'), y('erVisit', 'ER visit'),
    ],
  },
  {
    key: 'adrenal', title: 'Adrenal', unit: 'entry', units: 'entries', note: TYPED_LABS,
    fields: [
      n('cortisol', 'Cortisol'), n('acth', 'ACTH'), n('sodium', 'Sodium'), n('potassium', 'Potassium'),
      y('stressDoseGiven', 'Stress dose taken'), t('stressDoseMed', 'Stress-dose medication'), n('stressDoseMg', 'Stress dose (mg)'),
      t('stressDoseReason', 'Reason for stress dose'), y('routeInjection', 'Stress dose given by injection'),
      y('emergencyInjectionUsed', 'Emergency injection used'), y('unableToKeepMedsDown', 'Could not keep medication down'),
      y('vomiting', 'Vomiting'), y('severeWeakness', 'Severe weakness'), y('confusion', 'Confusion'), y('erVisit', 'ER visit'),
      n('severity', 'Severity (of 10)'),
      t('insufficiencySymptoms', 'Low-cortisol symptoms'), t('excessSymptoms', 'High-cortisol symptoms'),
    ],
  },
  {
    key: 'reproductive-health', title: 'Reproductive Health', unit: 'day', units: 'days',
    fields: [
      // The form started pain at 0 and flow at "none", and saved them untouched, so those values
      // can't be told apart from "didn't answer". Print only what somebody clearly chose.
      t('flow', 'Bleeding', ['none']), n('pain', 'Pain when rated above 0 (of 10)', [0]),
      t('symptoms', 'Symptoms'), t('mood', 'Mood'), n('bbt', 'Basal body temperature'),
      t('opk', 'Ovulation test'), t('cervicalFluid', 'Cervical fluid'), t('fertilitySymptoms', 'Fertility signs'),
    ],
  },
  {
    key: 'urine-dipstick', title: 'Urine Dipstick (home test strips)', unit: 'strip', units: 'strips',
    note: 'Home strips read by eye: a screening result, not a laboratory urinalysis.',
    fields: [
      t('leukocytes', 'Leukocytes'), t('nitrite', 'Nitrite'), t('blood', 'Blood'), t('protein', 'Protein'), t('glucose', 'Glucose'),
      t('ketones', 'Ketones'), t('bilirubin', 'Bilirubin'), t('urobilinogen', 'Urobilinogen'), t('ph', 'pH'), t('specificGravity', 'Specific gravity'),
      t('stripBrand', 'Strip brand'),
    ],
  },
  {
    key: 'gu', title: 'Genitourinary', unit: 'entry', units: 'entries',
    fields: [
      t('episodeType', 'Entry types', ['general']), t('voidingSymptoms', 'Voiding symptoms'), n('voidingFrequency', 'Times per day'), n('nocturia', 'Times per night'),
      y('retentionSuspected', 'Retention suspected'), n('estimatedRetentionMl', 'Estimated retained volume (mL)'), y('cathedRequired', 'Catheter needed'), n('cathedVolumeOut', 'Volume drained (mL)'),
      t('incontinenceType', 'Leakage type'), n('padsSoaked', 'Pads soaked in 24 h'), n('outputMl', 'Measured output (mL)'), t('color', 'Urine color'),
      y('bloodVisible', 'Visible blood'), y('flankPain', 'Flank pain'), y('feverPresent', 'Fever'), y('dysuria', 'Pain or burning when urinating'),
      t('painLocations', 'Pain location'), n('painSeverity', 'Pain (of 10)'), y('infectionSuspected', 'Infection suspected'), t('antibioticName', 'Antibiotic'),
      y('pelvicPressure', 'Pelvic pressure'), y('prolapseSensation', 'Prolapse sensation'), y('dyspareunia', 'Pain with sexual activity'), y('dischargePresent', 'Discharge'),
      y('erVisit', 'ER visit'), n('severity', 'Severity (of 10)'),
    ],
  },
  {
    key: 'ent', title: 'Ear, Nose & Throat', unit: 'entry', units: 'entries',
    fields: [
      t('episodeType', 'Entry types', ['general']), t('earSide', 'Ear side'), t('earSymptoms', 'Ear symptoms'), t('drainageCharacter', 'Drainage', ['none']),
      y('hearingChanged', 'Hearing change'), y('hearingSudden', 'Sudden hearing change'), y('tinnitusPresent', 'Tinnitus'), y('tinnitusPulsatile', 'Pulsing tinnitus'),
      t('vertigoType', 'Vertigo type'), t('sinusSymptoms', 'Sinus symptoms'), n('sinusDaysOngoing', 'Days of sinus symptoms'),
      t('throatSymptoms', 'Throat symptoms'), n('hoarsenessDays', 'Days hoarse'), n('nosebleedDurationMin', 'Nosebleed length (min)'),
      y('difficultyBreathing', 'Difficulty breathing'), y('drooling', 'Unable to swallow saliva'), { field: 'postAuricularSwelling', label: 'Swelling behind the ear', kind: 'yes', oldName: 'neckStiffness' },
      y('feverPresent', 'Fever'), y('erVisit', 'ER or urgent care'), n('severity', 'Severity (of 10)'),
    ],
  },
  {
    // ⚠️ Mood and thoughts of harm are left out here on purpose: the export screen explains why
    // those need their own deliberate yes (SENSITIVE_TRACKERS in print-export-modal.tsx).
    key: 'postpartum', title: 'Postpartum & Newborn', unit: 'entry', units: 'entries',
    fields: [
      t('deliveryType', 'Delivery'), t('lochiaFlow', 'Bleeding'), n('padsSoakedPerHour', 'Pads soaked per hour'), y('largeClots', 'Large clots'),
      t('fundusFirmness', 'Uterus'), t('recoverySymptoms', 'Recovery symptoms'), y('feverPresent', 'Fever'),
      t('feedMethod', 'Feeding method'), n('latchQuality', 'Latch (of 10)'), n('wetDiapers24h', 'Wet diapers in 24 h'), n('infantWeightG', 'Baby weight (g)'),
      n('infantFeverTempF', 'Baby temperature (F)'), y('infantFeedingPoorly', 'Baby feeding poorly or hard to wake'), y('jaundiceNoted', 'Jaundice'), y('jaundiceSpreading', 'Jaundice spreading'),
      y('erVisit', 'ER or urgent care'), n('severity', 'Discomfort (of 10)'),
    ],
  },
  {
    key: 'lines-tubes', title: 'Lines & Tubes', unit: 'entry', units: 'entries',
    fields: [
      t('deviceLabel', 'Device name'), t('deviceType', 'Device type'), t('problemType', 'What was logged', ['general']),
      y('redness', 'Redness'), y('warmth', 'Warmth'), y('swelling', 'Swelling'), y('drainagePresent', 'Drainage'), y('feverPresent', 'Fever'),
      y('fullyDislodged', 'Came all the way out'), y('partiallyDislodged', 'Came partly out'), y('noOutput', 'No output'), y('outputBlood', 'Blood in output'),
      n('outputMl', 'Output (mL)'), t('outputColor', 'Output color', ['normal']), n('painSeverity', 'Pain (of 10)'),
      y('providerNotified', 'Provider told'), y('homeHealthNotified', 'Home health told'), y('erVisit', 'ER visit'),
    ],
  },
  {
    key: 'brain-fog', title: 'Brain Fog', unit: 'entry', units: 'entries',
    fields: [t('severity', 'How bad'), t('symptoms', 'Symptoms'), t('triggers', 'Triggers')],
  },
]

const words = (slug: string): string => slug.replace(/[-_]+/g, ' ').trim()
const tidy = (v: number): string => String(Math.round(v * 100) / 100)

/** Plain lines for one tracker. Anything nobody answered simply isn't there. */
export function describeFields(entries: any[], fields: ReportField[]): string[] {
  const lines: string[] = []
  const ticked: string[] = []
  const when = (e: any) => String(e?.date || e?._date || '')
  const sorted = [...entries].sort((a, b) => when(a).localeCompare(when(b)))
  for (const f of fields) {
    const skip = new Set<unknown>(f.ignore || [])
    if (f.kind === 'yes') {
      const c = sorted.filter(e => e?.[f.field] === true || (!!f.oldName && e?.[f.oldName] === true)).length
      if (c) ticked.push(`${f.label} (${c})`)
    } else if (f.kind === 'num') {
      const vals = sorted.map(e => ({ v: num(e?.[f.field]), d: when(e) }))
        .filter((x): x is { v: number; d: string } => x.v !== null && !skip.has(x.v))
      if (!vals.length) continue
      const last = vals[vals.length - 1]
      const lastText = `${tidy(last.v)}${last.d ? ` on ${last.d}` : ''}`
      if (vals.length === 1) { lines.push(`${f.label}: ${lastText}`); continue }
      const all = vals.map(x => x.v)
      lines.push(`${f.label}: latest ${lastText}, range ${tidy(Math.min(...all))} to ${tidy(Math.max(...all))} (${vals.length} recorded)`)
    } else {
      const counts = new Map<string, number>()
      for (const e of sorted) for (const v of list(e?.[f.field])) {
        if (skip.has(v)) continue
        const w = words(v)
        if (w) counts.set(w, (counts.get(w) || 0) + 1)
      }
      if (counts.size) {
        lines.push(`${f.label}: ${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, c]) => `${k} (${c})`).join(', ')}`)
      }
    }
  }
  if (ticked.length) lines.push(`Also marked: ${ticked.join(', ')}`)
  return lines
}

// ─── 🏷️ Leaving things out ──────────────────────────────────────────────────
/**
 * Drop entries carrying a tag the person chose to leave out, whatever shape the row was saved in.
 * (Before, this only worked on one of the five shapes: a GU or sleep entry tagged "private"
 * printed anyway.) Returns null when nothing in the row survives.
 */
export function withoutTags(content: any, excluded: string[]): any | null {
  const out = (e: any) => Array.isArray(e?.tags) && e.tags.some((tag: string) => excluded.includes(tag))
  let c = content
  if (typeof c === 'string') { try { c = JSON.parse(c) } catch { return content } }
  if (!c || typeof c !== 'object') return content
  if (Array.isArray(c)) { const keep = c.filter(e => !out(e)); return keep.length ? keep : null }
  if (out(c)) return null
  if (Array.isArray(c.entries)) {
    const keep = c.entries.filter((e: any) => !out(e))
    return keep.length ? { ...c, entries: keep } : null
  }
  return content
}
