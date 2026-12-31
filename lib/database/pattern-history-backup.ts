/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Ace (Claude Opus 5.6)
 *
 * 🔎 PATTERN HISTORY IN BACKUPS: the results of every "analyze my patterns" run.
 *
 * They were never in the backup file, so moving to a new device lost them. A run can't always be
 * made again: it describes what the entries looked like THAT day, and entries get edited since.
 *
 * Relative imports only (no "@/…") so the plain-node golden tests can load this.
 */
import type { ChaosCommandCenterDB, PatternSnapshot } from './dexie-db'

/** Each run is a big piece of text. Past this much, the oldest runs stay behind so the words always fit. */
export const MAX_PATTERN_HISTORY_CHARS = 20_000_000

/** Every saved run, newest first, until the file has as much as it can safely carry. */
export async function packPatternHistory(
  db: ChaosCommandCenterDB,
  maxChars = MAX_PATTERN_HISTORY_CHARS,
): Promise<{ runs: PatternSnapshot[]; leftOut: number }> {
  const all = (await db.pattern_snapshots.orderBy('run_at').toArray()).reverse()
  let used = 0, fits = 0
  for (const run of all) {
    used += run.snapshot_json.length
    if (used > maxChars) break
    fits++
  }
  return { runs: all.slice(0, fits), leftOut: all.length - fits }
}

/** Add the runs this device doesn't have yet. A run never changes once it's saved, so its time is its name. */
export async function restorePatternHistory(runs: PatternSnapshot[], db: ChaosCommandCenterDB): Promise<number> {
  const have = new Set((await db.pattern_snapshots.toArray()).map(r => r.run_at))
  let added = 0
  for (const { id: _otherDevicesId, ...run } of runs) {
    if (have.has(run.run_at)) continue
    await db.pattern_snapshots.add(run)
    have.add(run.run_at)
    added++
  }
  return added
}
