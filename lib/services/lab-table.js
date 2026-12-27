"use strict";
/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🧪 "NORMAL" IS WHERE THINGS HIDE.
 *
 * The printout used to list only flagged labs. Ren, 2026-12-24: that's exactly where you lose
 * "the BARE EDGE of normal but isn't". A number can sit on the last inch of its range, or slide
 * down three draws in a row, or be one half of a pair that only makes sense together, and every
 * piece of that prints as a separate little green "fine".
 *
 * So every result gets a row, and the row says three things in plain words:
 *   where it sits   "at the very bottom of the range", "near the top"
 *   what it did     the earlier draws, newest first, and "fell each time" when it did
 *   who it's with   TSH next to T4 and T3, ferritin next to iron
 *
 * It describes numbers. It doesn't diagnose, and it never says "normal".
 *
 * PURE: no imports, so the golden suite compiles it as-is.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.labKey = labKey;
exports.whereInRange = whereInRange;
exports.describeEarlier = describeEarlier;
exports.labRows = labRows;
const words = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/** Same test, however the lab spelled it: "T4, FREE", "Free T4" and "FREE T4" are one test. */
function labKey(name) {
    const w = words(name).filter(x => !['serum', 'plasma', 'level', 'blood', 'total'].includes(x) || words(name).length === 1);
    const joined = w.join(' ');
    if (/^(tsh|thyroid stimulating hormone|thyrotropin)\b/.test(joined))
        return 'tsh';
    // "total" matters for T3 and T4, so it goes back on for those
    const total = words(name).includes('total') && w.some(x => x === 't3' || x === 't4') ? ['total'] : [];
    return [...w, ...total].sort().join(' ');
}
/** Results that a doctor reads together. Order inside a group is the order they print in. */
const PARTNERS = [
    { group: 'Thyroid', tests: [/^tsh$/, /\bt4\b/, /\bt3\b/, /thyro(id|globulin|peroxidase)|\btpo\b|\btrab\b/] },
    { group: 'Iron', tests: [/ferritin/, /\biron\b/, /\btibc\b|transferrin/] },
    { group: 'Blood sugar', tests: [/a1c/, /glucose/, /insulin|c peptide|peptide c/] },
    { group: 'Kidney', tests: [/creatinine/, /\begfr\b|\bgfr\b/, /\bbun\b|urea/] },
    { group: 'Liver', tests: [/\balt\b/, /\bast\b/, /alkaline|\balp\b/, /bilirubin/, /\bggt\b/, /albumin/] },
    { group: 'Muscle', tests: [/\bck\b|creatine kinase|\bcpk\b/, /aldolase/] },
    { group: 'Inflammation', tests: [/\besr\b|sedimentation/, /\bcrp\b|reactive/] },
    { group: 'Complement', tests: [/\bc3\b/, /\bc4\b/, /\bch50\b/] },
    { group: 'Blood count', tests: [/\bwbc\b/, /\brbc\b/, /hemoglobin|\bhgb\b/, /hematocrit|\bhct\b/, /\bmcv\b/, /platelet/] },
];
function placeOf(key) {
    for (let g = 0; g < PARTNERS.length; g++) {
        const t = PARTNERS[g].tests.findIndex(re => re.test(key));
        if (t >= 0)
            return { group: PARTNERS[g].group, order: g * 100 + t };
    }
    return { group: 'Other', order: 100000 };
}
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Where the number sits in ITS OWN lab's range, in plain words. Outer tenth counts as the edge. */
function whereInRange(r) {
    const v = num(r.value), lo = num(r.reference_low), hi = num(r.reference_high);
    if (v === null)
        return '';
    if (lo !== null && v < lo)
        return 'below the range';
    if (hi !== null && v > hi)
        return 'above the range';
    // A range that starts at 0 (or has no floor) isn't a floor anyone can be "at the bottom" of.
    const floor = lo !== null && lo > 0 ? lo : null;
    if (floor !== null && v === floor)
        return 'at the very bottom of the range';
    if (hi !== null && v === hi)
        return 'at the very top of the range';
    if (hi === null || hi <= 0)
        return '';
    const start = lo ?? 0;
    if (hi <= start)
        return '';
    const pos = (v - start) / (hi - start);
    if (floor !== null && pos <= 0.1)
        return 'near the bottom of the range';
    if (pos >= 0.9)
        return 'near the top of the range';
    return '';
}
/**
 * The draws before this one, newest first, and whether it moved the same way every time.
 * Needs three draws to say "each time", with the same unit and the same range: two labs that
 * measure differently would make a slope out of nothing.
 */
function describeEarlier(latest, before, show = 4) {
    const older = before.filter(b => num(b.value) !== null && (b.unit || '').toLowerCase() === (latest.unit || '').toLowerCase());
    if (!older.length)
        return '';
    const text = older.slice(0, show).map(b => `${b.value} (${b.date})`).join(', ');
    if (num(latest.value) === null)
        return text;
    const run = [latest];
    for (const b of older) {
        if (b.reference_low !== latest.reference_low || b.reference_high !== latest.reference_high)
            break;
        run.push(b);
    }
    const steps = (dir) => {
        let i = 1;
        while (i < run.length && Math.sign(run[i - 1].value - run[i].value) === dir)
            i++;
        return i;
    };
    for (const [dir, word] of [[-1, 'Fell'], [1, 'Rose']]) {
        const draws = steps(dir);
        if (draws >= 3)
            return `${text}. ${word} each time since ${run[draws - 1].date}.`;
    }
    return text;
}
/**
 * One row per test: the newest result between start and end, with everything older behind it.
 * `all` should be every lab on file, so a slide that began before the report's dates still shows.
 */
function labRows(all, start, end) {
    const byTest = new Map();
    for (const r of all) {
        if (!r?.test_name || !r.date)
            continue;
        // "00) Sodium Chloride" is a line from an ER's medicine orders that the reader took for a lab
        if (/^\s*\d+\s*\)/.test(r.test_name))
            continue;
        const key = labKey(r.test_name);
        if (!key)
            continue;
        byTest.set(key, [...(byTest.get(key) || []), r]);
    }
    const rows = [];
    for (const [key, list] of byTest) {
        // newest first; the same draw imported twice counts once
        const seen = new Set();
        const sorted = [...list].sort((a, b) => b.date.localeCompare(a.date)).filter(r => {
            const id = `${r.date}|${r.value ?? r.value_text}`;
            if (seen.has(id))
                return false;
            seen.add(id);
            return true;
        });
        const i = sorted.findIndex(r => r.date >= start && r.date <= end);
        if (i < 0)
            continue;
        const latest = sorted[i];
        rows.push({
            ...placeOf(key), name: latest.test_name, date: latest.date, result: latest,
            where: whereInRange(latest), earlier: describeEarlier(latest, sorted.slice(i + 1).filter(r => r.date < latest.date)),
        });
    }
    return rows.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)).map(({ order: _order, ...row }) => row);
}
