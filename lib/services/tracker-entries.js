"use strict";
/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.5)
 *
 * 🛟 THE SAFETY NET: read a tracker row's entries, whatever shape it was saved in.
 *
 * Lumen's read-only audit (2026-12-13, D:/Ace/arms/command_tracker_shape_audit_lumen_2026-12-13.md)
 * found 20 trackers saving in five different shapes: a bare array, { entries: [...] }, one object
 * per day, one row per entry, and any of those JSON-stringified. The plan is to move them all to
 * ONE shape ({ entries: [...] } under category 'tracker'). This helper comes FIRST, before any
 * migration, because once every reader goes through it, an old backup, a not-yet-migrated row,
 * or an older device syncing late all still read correctly. No one's entries can vanish because
 * a reader expected the wrong shape.
 *
 * PURE: no imports, so the golden suite compiles it as-is.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.unpackTrackerEntries = unpackTrackerEntries;
/**
 * Every entry in one stored row, as a plain list:
 *   "[...]" or [...]                 → that list
 *   { entries: [...] } (or a string) → the entries
 *   { ...one object... }             → [that object]   (one-per-day and one-row-per-entry trackers)
 *   null / "" / junk / {}            → []
 * Nulls and non-objects inside a list are dropped, never passed on.
 */
function unpackTrackerEntries(content) {
    let c = content;
    if (typeof c === 'string') {
        const s = c.trim();
        if (!s)
            return [];
        try {
            c = JSON.parse(s);
        }
        catch {
            return [];
        }
    }
    if (c == null || typeof c !== 'object')
        return [];
    if (Array.isArray(c))
        return c.filter(e => e != null && typeof e === 'object');
    if (Array.isArray(c.entries))
        return c.entries.filter((e) => e != null && typeof e === 'object');
    if (typeof c.entries === 'string')
        return unpackTrackerEntries(c.entries);
    return Object.keys(c).length ? [c] : [];
}
