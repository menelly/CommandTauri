"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.EXTRA_SECTIONS = exports.isDisabilityRow = exports.isEmploymentRow = exports.isMissedWorkRow = exports.medScheduleParts = exports.isCaudaEquinaPattern = exports.isAnaphylaxis = exports.neededEmergencyCare = exports.usedEpinephrine = exports.hasBloodInUrine = exports.isMultiRescue = exports.headPainRescueMeds = exports.isHeadPainPreventive = exports.isSyncope = exports.meanOrNull = void 0;
exports.movementEnergy = movementEnergy;
exports.energyAfterMovement = energyAfterMovement;
exports.glucoseFacts = glucoseFacts;
exports.sensorFacts = sensorFacts;
exports.describeFields = describeFields;
exports.withoutTags = withoutTags;
const local_day_1 = require("../utils/local-day");
const list = (v) => Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' && v ? [v] : [];
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
/** The average, or null when there is nothing to average. (0 would be a claim.) */
const meanOrNull = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
exports.meanOrNull = meanOrNull;
// ─── ❤️ Fainting ────────────────────────────────────────────────────────────
/** A full faint, however it was logged. "Pre-syncope (near-faint)" is not one. */
const isSyncope = (e) => !!e && (e.episodeType === 'syncope' || !!e.locOccurred || list(e.symptoms).some(s => /^syncope\b/i.test(s.trim())));
exports.isSyncope = isSyncope;
// ─── 🤯 Head pain: rescue vs preventive ─────────────────────────────────────
/** Medicines taken on a schedule to have FEWER headaches, not because of today's. */
const HEAD_PAIN_PREVENTIVES = new Set(['atogepant', 'cgrp-injectable', 'preventive-medication']);
const isHeadPainPreventive = (id) => HEAD_PAIN_PREVENTIVES.has(id);
exports.isHeadPainPreventive = isHeadPainPreventive;
/** The medicines taken FOR this headache. Older entries mixed the monthly shot in with these. */
const headPainRescueMeds = (e) => list(e?.rescueMedicationsTaken).filter(m => !(0, exports.isHeadPainPreventive)(m));
exports.headPainRescueMeds = headPainRescueMeds;
/**
 * Did this headache need more than one rescue dose? The form ticks "redosed" by itself once it
 * sees two medicines, so on older entries that tick can come from one rescue plus a shot day.
 * We only trust the tick when the preventives can't have caused it.
 */
const isMultiRescue = (e) => {
    if (!e)
        return false;
    if ((0, exports.headPainRescueMeds)(e).length >= 2)
        return true;
    return !!e.rescueRedosed && list(e.rescueMedicationsTaken).length < 2;
};
exports.isMultiRescue = isMultiRescue;
// ─── 🚽 Blood in urine ──────────────────────────────────────────────────────
/** The checkbox OR the "🚨 Blood in urine" choice in the dropdown. */
const hasBloodInUrine = (e) => !!e && (!!e.bloodInUrine || e.urinaryType === 'blood');
exports.hasBloodInUrine = hasBloodInUrine;
// ─── 💉 EpiPens and emergency care: a chip and a checkbox for the same thing ─
const treatmentsOf = (e) => [...list(e?.treatmentGiven), ...list(e?.treatmentApplied), ...list(e?.treatments)];
const usedEpinephrine = (e) => !!e && (!!e.epipenUsed || !!e.epinephrineGiven || treatmentsOf(e).some(x => /epipen|epinephrine/i.test(x)));
exports.usedEpinephrine = usedEpinephrine;
/** The skin tracker has one chip for "ER / urgent care", so the report says both beside this number. */
const neededEmergencyCare = (e) => !!e && (!!e.erVisitRequired || !!e.erVisit || !!e.emergencyServicesCalled ||
    treatmentsOf(e).some(x => /^emergency room|^called 911|^er\b/i.test(x.trim())));
exports.neededEmergencyCare = neededEmergencyCare;
const isAnaphylaxis = (e) => !!e && (e.episodeType === 'severe-anaphylaxis' || (0, exports.usedEpinephrine)(e));
exports.isAnaphylaxis = isAnaphylaxis;
// ─── 🦵 Cauda equina needs a back in it ─────────────────────────────────────
/** Same rule as the live warning in the pain form (pain-constants.ts). */
const isCaudaEquinaPattern = (e) => {
    const where = [...list(e?.painLocations), ...list(e?.painLocation)];
    return where.some(l => /back|tailbone/i.test(l)) && !!(e.legWeakness || e.bowelBladderChanges || e.saddleAnesthesia);
};
exports.isCaudaEquinaPattern = isCaudaEquinaPattern;
// ─── 🏃 Energy before and after moving ──────────────────────────────────────
/**
 * The movement form used to start both sliders at 5 and save them untouched. So 5 and 5 can't be
 * told apart from "never answered", and counting it would tell a doctor "activity cost nothing".
 */
function movementEnergy(entries) {
    const before = [], after = [];
    let dropped = 0, untouched = 0;
    for (const e of entries) {
        const b = num(e?.energyBefore), a = num(e?.energyAfter);
        if (b === null || a === null || b < 1 || a < 1)
            continue;
        if (b === 5 && a === 5) {
            untouched++;
            continue;
        }
        before.push(b);
        after.push(a);
        if (a < b)
            dropped++;
    }
    return { rated: before.length, dropped, before: (0, exports.meanOrNull)(before), after: (0, exports.meanOrNull)(after), untouched };
}
/**
 * 😮‍💨 The crash comes a day or two LATER (Ren, 2026-12-24), so look there. For every day with a
 * morning energy number, did either of the next two mornings start lower? Counted separately for
 * days with movement and days without, because energy goes up and down anyway, and only the
 * difference between the two means something.
 */
function energyAfterMovement(movementDays, mornings) {
    const moved = new Set(movementDays), byDay = new Map(mornings.filter(m => m.date && m.spoons > 0).map(m => [m.date, m.spoons]));
    const after = (day, by) => {
        const d = (0, local_day_1.storedDay)(day);
        d.setDate(d.getDate() + by);
        return byDay.get((0, local_day_1.formatDateForStorage)(d));
    };
    const out = { movement: { days: 0, lower: 0 }, rest: { days: 0, lower: 0 } };
    for (const [day, spoons] of byDay) {
        const next = [after(day, 1), after(day, 2)].filter((v) => v !== undefined);
        if (!next.length)
            continue;
        const side = moved.has(day) ? out.movement : out.rest;
        side.days++;
        if (Math.min(...next) < spoons)
            side.lower++;
    }
    return out;
}
// ─── 💊 When a medicine is taken ────────────────────────────────────────────
/** The real dose times, plus the optional note. (The report used to print only the note.) */
const medScheduleParts = (m) => ({
    times: list(m?.reminderTimes),
    note: typeof m?.time === 'string' ? m.time.trim() : '',
});
exports.medScheduleParts = medScheduleParts;
// ─── 💼 Missed work and disability records ──────────────────────────────────
/** Each record is saved in its own row ("missed-work-<id>"), so match the start of the name. */
const isMissedWorkRow = (sub) => sub === 'missed-work' || sub.startsWith('missed-work-');
exports.isMissedWorkRow = isMissedWorkRow;
const isEmploymentRow = (sub) => sub === 'employment-history' || sub.startsWith('employment-history-');
exports.isEmploymentRow = isEmploymentRow;
const isDisabilityRow = (sub) => sub === 'disability-applications' || sub.startsWith('disability-application-');
exports.isDisabilityRow = isDisabilityRow;
function glucoseFacts(entries) {
    const values = [];
    const lows = [];
    const ketones = [];
    const insulin = new Map();
    const days = new Set();
    let carbEntries = 0, carbTotal = 0, lowTreatments = 0, lowTreatmentCarbs = 0;
    for (const e of entries) {
        if (!e)
            continue;
        const date = String(e.entry_date || e._date || e.date || '');
        if (date)
            days.add(date);
        const g = num(e.blood_glucose);
        // No "that can't be right" filter, on purpose: real readings from real people look impossible.
        if (g !== null && g > 0) {
            values.push(g);
            if (g < 70)
                lows.push({ date, time: String(e.entry_time || ''), value: g });
        }
        const k = num(e.ketones);
        if (k !== null)
            ketones.push({ date, value: k });
        const c = num(e.carbs);
        if (e.treated_low === true) {
            lowTreatments++;
            lowTreatmentCarbs += c ?? 0;
        }
        else if (c !== null && c > 0) {
            carbEntries++;
            carbTotal += c;
        }
        const units = num(e.insulin_amount);
        if (units !== null && units > 0) {
            const type = String(e.insulin_type || 'type not recorded');
            const row = insulin.get(type) || { type, doses: 0, units: 0 };
            row.doses++;
            row.units += units;
            insulin.set(type, row);
        }
    }
    lows.sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
    return {
        readings: values.length,
        min: values.length ? Math.min(...values) : null,
        max: values.length ? Math.max(...values) : null,
        mean: (0, exports.meanOrNull)(values),
        below70: values.filter(v => v < 70).length,
        below54: values.filter(v => v < 54).length,
        above180: values.filter(v => v > 180).length,
        above250: values.filter(v => v > 250).length,
        lows,
        carbEntries, carbTotal, lowTreatments, lowTreatmentCarbs,
        insulin: [...insulin.values()].sort((a, b) => b.units - a.units),
        ketones,
        days: days.size,
    };
}
/**
 * Two sources on one day are usually the SAME sensor arriving twice (a Dexcom file plus Nightscout),
 * so each day uses whichever one has more readings instead of counting everything double.
 */
function sensorFacts(rows) {
    const points = [];
    const used = new Set(), days = new Set();
    for (const row of rows) {
        let c = row.content;
        if (typeof c === 'string') {
            try {
                c = JSON.parse(c);
            }
            catch {
                continue;
            }
        }
        const all = Object.entries((c?.sources || {}))
            .filter(([, p]) => Array.isArray(p) && p.length).sort((a, b) => b[1].length - a[1].length);
        if (!all.length)
            continue;
        used.add(all[0][0]);
        days.add(row.date);
        points.push(...all[0][1].filter(p => Array.isArray(p) && num(p[1]) !== null));
    }
    if (!points.length)
        return null;
    const share = (test) => Math.round(points.filter(test).length / points.length * 1000) / 10;
    // "Low" means under what the sensor can measure (40), so it always belongs in the lowest band
    const lo = (p) => p[2] === 'lo', hi = (p) => p[2] === 'hi';
    const numbers = points.filter(p => !lo(p) && !hi(p)).map(p => p[1]);
    return {
        days: days.size, readings: points.length, sources: [...used],
        mean: (0, exports.meanOrNull)(points.map(p => p[1])),
        below54: share(p => lo(p) || (!hi(p) && p[1] < 54)),
        from54to69: share(p => !lo(p) && !hi(p) && p[1] >= 54 && p[1] < 70),
        inRange: share(p => !lo(p) && !hi(p) && p[1] >= 70 && p[1] <= 180),
        from181to250: share(p => !lo(p) && !hi(p) && p[1] > 180 && p[1] <= 250),
        above250: share(p => hi(p) || (!lo(p) && p[1] > 250)),
        saidLow: points.filter(lo).length, saidHigh: points.filter(hi).length,
        lowest: numbers.length ? Math.min(...numbers) : null, highest: numbers.length ? Math.max(...numbers) : null,
    };
}
const n = (field, label, ignore) => ({ field, label, kind: 'num', ignore });
const y = (field, label) => ({ field, label, kind: 'yes' });
const t = (field, label, ignore) => ({ field, label, kind: 'tally', ignore });
const TYPED_LABS = 'Lab values are as typed in by the patient. Units and reference ranges are on the original lab report.';
exports.EXTRA_SECTIONS = [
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
];
const words = (slug) => slug.replace(/[-_]+/g, ' ').trim();
const tidy = (v) => String(Math.round(v * 100) / 100);
/** Plain lines for one tracker. Anything nobody answered simply isn't there. */
function describeFields(entries, fields) {
    const lines = [];
    const ticked = [];
    const when = (e) => String(e?.date || e?._date || '');
    const sorted = [...entries].sort((a, b) => when(a).localeCompare(when(b)));
    for (const f of fields) {
        const skip = new Set(f.ignore || []);
        if (f.kind === 'yes') {
            const c = sorted.filter(e => e?.[f.field] === true || (!!f.oldName && e?.[f.oldName] === true)).length;
            if (c)
                ticked.push(`${f.label} (${c})`);
        }
        else if (f.kind === 'num') {
            const vals = sorted.map(e => ({ v: num(e?.[f.field]), d: when(e) }))
                .filter((x) => x.v !== null && !skip.has(x.v));
            if (!vals.length)
                continue;
            const last = vals[vals.length - 1];
            const lastText = `${tidy(last.v)}${last.d ? ` on ${last.d}` : ''}`;
            if (vals.length === 1) {
                lines.push(`${f.label}: ${lastText}`);
                continue;
            }
            const all = vals.map(x => x.v);
            lines.push(`${f.label}: latest ${lastText}, range ${tidy(Math.min(...all))} to ${tidy(Math.max(...all))} (${vals.length} recorded)`);
        }
        else {
            const counts = new Map();
            for (const e of sorted)
                for (const v of list(e?.[f.field])) {
                    if (skip.has(v))
                        continue;
                    const w = words(v);
                    if (w)
                        counts.set(w, (counts.get(w) || 0) + 1);
                }
            if (counts.size) {
                lines.push(`${f.label}: ${[...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, c]) => `${k} (${c})`).join(', ')}`);
            }
        }
    }
    if (ticked.length)
        lines.push(`Also marked: ${ticked.join(', ')}`);
    return lines;
}
// ─── 🏷️ Leaving things out ──────────────────────────────────────────────────
/**
 * Drop entries carrying a tag the person chose to leave out, whatever shape the row was saved in.
 * (Before, this only worked on one of the five shapes: a GU or sleep entry tagged "private"
 * printed anyway.) Returns null when nothing in the row survives.
 */
function withoutTags(content, excluded) {
    const out = (e) => Array.isArray(e?.tags) && e.tags.some((tag) => excluded.includes(tag));
    let c = content;
    if (typeof c === 'string') {
        try {
            c = JSON.parse(c);
        }
        catch {
            return content;
        }
    }
    if (!c || typeof c !== 'object')
        return content;
    if (Array.isArray(c)) {
        const keep = c.filter(e => !out(e));
        return keep.length ? keep : null;
    }
    if (out(c))
        return null;
    if (Array.isArray(c.entries)) {
        const keep = c.entries.filter((e) => !out(e));
        return keep.length ? { ...c, entries: keep } : null;
    }
    return content;
}
