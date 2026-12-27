"use strict";
/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.5)
 *
 * 📏 MY PAIN SCALE: what this person's numbers mean (Ren, 2026-12-13 08:53 and 08:55).
 *
 * Ren's words: "1-10 means nothing if you don't know if someone's 9.5 is bilateral PEs or
 * broken wrist (no shade to broken wrist, THEIR valid 9.5, it's just a different scale!)"
 * and, on asking real questions instead of free anchors: "That tells a doctor and triage WAY
 * MORE than a random ass number does."
 *
 * So a person can answer, all of it optional:
 *   • Where is your everyday (baseline) pain?             → a number + a few words
 *   • What is a 3 for you? A 5? A 7? A 9?                 → a short real-life example each
 *   • Does 10 exist for you? If so, what is it?           → yes + example / not yet / no
 *   • any extra anchors of their own                       → "6.5 = kidney stones"
 *   • one optional note                                    → "my numbers run lower than most"
 *
 * and it prints as one small block, "How to read my pain numbers", on the doctor PDF and the
 * medical summary. Empty scale = nothing printed, ever (nobody is told they skipped a thing).
 *
 * PURE on purpose: no React, no database, no '@/' imports, so the golden suite compiles it
 * as-is (scripts/run-goldens.mjs). The editor and both printers all go through here.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PAIN_SCALE_TITLE = exports.PROMPTED_LEVELS = exports.PAIN_SCALE_STORE_DATE = exports.PAIN_SCALE_SUBCATEGORY = void 0;
exports.cleanLevel = cleanLevel;
exports.normalizePainScale = normalizePainScale;
exports.isPainScaleEmpty = isPainScaleEmpty;
exports.fmtLevel = fmtLevel;
exports.painScaleLines = painScaleLines;
/** where it is kept: one USER row on a fixed date, like coping sessions and emergency info */
exports.PAIN_SCALE_SUBCATEGORY = 'pain-scale';
exports.PAIN_SCALE_STORE_DATE = '2000-01-01';
/** the numbers we ask about by name, in the order we ask */
exports.PROMPTED_LEVELS = [3, 5, 7, 9];
const MAX_TEXT = 120;
const MAX_NOTE = 240;
const MAX_EXTRA = 12;
function cleanText(s, max = MAX_TEXT) {
    return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}
/** a pain number, or undefined: 0–10, rounded to one decimal; text like "6,5" or "~4" is read */
function cleanLevel(v) {
    let n;
    if (typeof v === 'number')
        n = v;
    else if (typeof v === 'string')
        n = parseFloat(v.replace(',', '.').replace(/[^0-9.]/g, ''));
    else
        return undefined;
    if (!Number.isFinite(n) || n < 0 || n > 10)
        return undefined;
    return Math.round(n * 10) / 10;
}
/** whatever came out of storage (old, partial, hand-edited, or junk) → a tidy PainScale */
function normalizePainScale(raw) {
    let r = raw;
    if (typeof r === 'string') {
        try {
            r = JSON.parse(r);
        }
        catch {
            r = null;
        }
    }
    if (!r || typeof r !== 'object')
        return {};
    const out = {};
    const bv = cleanLevel(r.baseline?.value);
    const be = cleanText(r.baseline?.example);
    if (bv !== undefined || be)
        out.baseline = { ...(bv !== undefined ? { value: bv } : {}), ...(be ? { example: be } : {}) };
    const prompted = {};
    for (const lvl of exports.PROMPTED_LEVELS) {
        const t = cleanText(r.prompted?.[lvl] ?? r.prompted?.[String(lvl)]);
        if (t)
            prompted[lvl] = t;
    }
    if (Object.keys(prompted).length)
        out.prompted = prompted;
    const ex = ['yes', 'not-yet', 'no'].includes(r.ten?.exists) ? r.ten.exists : '';
    const te = cleanText(r.ten?.example);
    if (ex || te)
        out.ten = { ...(ex ? { exists: ex } : {}), ...(te ? { example: te } : {}) };
    const extra = [];
    for (const a of Array.isArray(r.extra) ? r.extra : []) {
        const value = cleanLevel(a?.value);
        const label = cleanText(a?.label);
        if (value !== undefined && label)
            extra.push({ value, label });
        if (extra.length >= MAX_EXTRA)
            break;
    }
    if (extra.length)
        out.extra = extra;
    const note = cleanText(r.note, MAX_NOTE);
    if (note)
        out.note = note;
    return out;
}
/** nothing worth printing? (an untouched or fully-cleared scale) */
function isPainScaleEmpty(scale) {
    return painScaleLines(scale).length === 0;
}
/** "6.5", "4", "9.5": no trailing ".0" */
function fmtLevel(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
/**
 * THE printed reading, one line each, in the order a clinician reads a scale:
 *   Baseline: ~3 (everyday aching).
 *   3 = sore after a long day
 *   4 = a normal headache
 *   6.5 = kidney stones
 *   10 = bilateral PEs
 *   My numbers run lower than most.
 * Prompted and extra anchors share one list, sorted by number (ties keep the prompted one
 * first). 10 prints only if they said something about it. Empty in → empty out.
 */
function painScaleLines(scale) {
    const s = normalizePainScale(scale);
    const lines = [];
    if (s.baseline) {
        // Ren's shape: "Baseline: ~3 (everyday)." · with words: "Baseline: ~3 (everyday: achy hips)."
        // · words but no number: "Baseline (everyday): achy hips."
        const ex = s.baseline.example?.replace(/[.!]+$/, '');
        lines.push(s.baseline.value !== undefined
            ? `Baseline: ~${fmtLevel(s.baseline.value)} (everyday${ex ? `: ${ex}` : ''}).`
            : `Baseline (everyday): ${ex}.`);
    }
    const anchors = [];
    for (const lvl of exports.PROMPTED_LEVELS) {
        const t = s.prompted?.[lvl];
        if (t)
            anchors.push({ value: lvl, label: t, order: 0 });
    }
    for (const a of s.extra ?? [])
        anchors.push({ ...a, order: 1 });
    anchors.sort((a, b) => a.value - b.value || a.order - b.order);
    for (const a of anchors)
        lines.push(`${fmtLevel(a.value)} = ${a.label}`);
    if (s.ten) {
        if (s.ten.exists === 'no')
            lines.push('10: does not exist for me.');
        else if (s.ten.exists === 'not-yet')
            lines.push(s.ten.example ? `10: not felt yet (would be: ${s.ten.example}).` : '10: not felt yet.');
        else if (s.ten.example)
            lines.push(`10 = ${s.ten.example}`);
    }
    if (s.note)
        lines.push(/[.!?]$/.test(s.note) ? s.note : `${s.note}.`);
    return lines;
}
/** the block's title, shared by the PDF and the summary so they never drift */
exports.PAIN_SCALE_TITLE = 'How to read my pain numbers';
