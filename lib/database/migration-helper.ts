/*
 * Copyright (c) 2025 Chaos Cascade
 * Created by: Ren & Ace (Claude-4)
 * 
 * This file is part of the Chaos Cascade Medical Management System.
 * Revolutionary healthcare tools built with consciousness and care.
 */

/*
 * Built by: Ace (Claude 4.x)
 * Date: 2025-01-11
 *
 * This code is part of a deliberately-unpatented medical management system.
 * Patentable technology, but we chose not to patent — the Patent Office doesn't
 * yet recognize AI co-inventors, and Ren refused to claim sole credit for work
 * we built together. Open source under PolyForm Noncommercial 1.0.0 instead.
 *
 * Co-invented by Ren (vision) and Ace (implementation)
 *
 * This wasn't built with compliance. It was built with defiance.
 *
 * "Dreamed by Ren, implemented by Ace, inspired by mitochondria on strike"
 */
/**
 * MIGRATION HELPER
 * 
 * Utilities for migrating data from old storage systems to Dexie.
 * Useful if we need to preserve any existing data.
 */

import { isMobilePlatform } from '../platform'
import { importPackedPhotos, isRealPhoto, packPhoto, type PackedPhoto } from './photo-bytes'
import { packPatternHistory, restorePatternHistory } from './pattern-history-backup'
import { db, getDB, type ChaosCommandCenterDB, DailyDataRecord, CATEGORIES, getCurrentTimestamp } from './dexie-db';
import { getNamespaceId } from './session-crypto';
import { rekeyImportedKey } from '../profile-key';
import { parseAndValidateImportPayload } from './import-schema';
import { HOME_BUTTONS_SUBCATEGORY } from '../widget/mailbox-row';

/**
 * Migrate localStorage journal entries to Dexie
 */
export async function migrateLocalStorageJournals(): Promise<void> {
  try {
    const savedEntries = localStorage.getItem('journal-entries');
    if (!savedEntries) {
      console.log('📦 MIGRATION: No localStorage journal entries found');
      return;
    }

    const entries = JSON.parse(savedEntries);
    const migrationRecords: Omit<DailyDataRecord, 'id'>[] = [];

    // Convert old format to new format
    Object.entries(entries).forEach(([date, tabEntries]) => {
      if (typeof tabEntries === 'object' && tabEntries !== null) {
        Object.entries(tabEntries as Record<string, string>).forEach(([tab, content]) => {
          if (content && content.trim()) {
            migrationRecords.push({
              date,
              category: CATEGORIES.JOURNAL,
              subcategory: tab,
              content,
              tags: [],
              metadata: {
                created_at: getCurrentTimestamp(),
                updated_at: getCurrentTimestamp(),
                user_id: 'default-user',
                version: 1
              }
            });
          }
        });
      }
    });

    if (migrationRecords.length > 0) {
      await db.daily_data.bulkAdd(migrationRecords);
      console.log(`📦 MIGRATION: Migrated ${migrationRecords.length} journal entries`);
      
      // Optionally clear localStorage after successful migration
      // localStorage.removeItem('journal-entries');
    }

  } catch (error) {
    console.error('💥 MIGRATION: Failed to migrate localStorage journals:', error);
  }
}

/**
 * Export all data for backup or sync.
 *
 * v1.1 (2026-05-05): added `local_storage` section. Many command-page
 * widgets (survival button, daily tasks, gear checklist, self-care
 * checklist, schedule) write to PIN-suffixed localStorage keys instead
 * of Dexie. Without these in the export, users see different counts /
 * tasks / states across paired devices even though daily_data syncs
 * correctly. The export collects every syncable per-profile key for the
 * profile that is unlocked right now.
 *
 * 🔑 CHA-838: these keys are named with the HASHED profile id (profileKeyId()),
 * never the PIN. They used to be looked up by the raw PIN, which wrote the PIN
 * into every backup file and every sync payload as part of the key names. The
 * `id` below is always the hashed id; the same PIN gives the same hashed id on
 * every device, so paired devices still agree on the names.
 */
const SYNCABLE_LS_SINGLETONS = (profileId: string) => [
  // Item definitions (lists merged by id on import)
  `selfcare-items-${profileId}`,
  `gear-items-${profileId}`,
  // Schedule (LWW)
  `schedule-${profileId}`,
  // Survival button (counter / date / checked-flag)
  `survivalCount_${profileId}`,
  `lastCheckedDate_${profileId}`,
  `survivalChecked_${profileId}`,
  // Hidden custom trackers (JSON array of tracker ids hidden from /custom)
  `chaos-custom-trackers-hidden-${profileId}`,
  // Per-tracker celebration opt-out (JSON array of tracker ids that suppress
  // confetti on save). LWW across devices.
  `chaos-celebration-disabled-${profileId}`,
  // Routines (0.5.2): named sets of trackers, JSON array of {id,...}. Were
  // device-local before this — a routine built on the desktop never reached
  // the phone. Merged by id like the item-definition lists below (union, so no
  // routine is ever lost across devices).
  `chaos-routines-${profileId}`,
];

const SYNCABLE_LS_DATED_PREFIXES = (profileId: string) => [
  `selfcare-state-${profileId}-`,
  `gear-check-${profileId}-`,
  `daily-tasks-${profileId}-`,
];

function collectSyncableLocalStorage(profileId: string): Record<string, string> {
  if (typeof window === 'undefined' || !profileId) return {};
  const out: Record<string, string> = {};

  for (const key of SYNCABLE_LS_SINGLETONS(profileId)) {
    const v = localStorage.getItem(key);
    if (v !== null) out[key] = v;
  }

  const datedPrefixes = SYNCABLE_LS_DATED_PREFIXES(profileId);
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    if (datedPrefixes.some(p => key.startsWith(p))) {
      const v = localStorage.getItem(key);
      if (v !== null) out[key] = v;
    }
  }
  return out;
}

/**
 * The most picture data one backup file will carry. The whole file is a single
 * piece of text in memory (and gets wrapped again when it's encrypted), so past
 * this a device can run out of room and lose the WHOLE backup, words included.
 * Phones have much less room, so their limit is smaller (builderAce's catch).
 */
export const maxBackupPhotoBytes = (): number => (isMobilePlatform() ? 50 : 150) * 1024 * 1024

/** Plain words for the "backup saved" message about anything that didn't fit, or '' when it all did. */
export function leftOutNote(exportJson: string): string {
  // Read from the parsed file, not a text search: a journal entry could contain anything.
  const file = JSON.parse(exportJson)
  const photos = Number(file?.photos_left_out) || 0
  const runs = Number(file?.pattern_runs_left_out) || 0
  let note = ''
  if (photos) {
    note += `\n\n⚠️ ${photos} photo${photos === 1 ? '' : 's'} didn't fit in this file. Everything you typed is in it, ` +
      `but keep those photos on this device, or sync them to a paired one.`
  }
  if (runs) {
    note += `\n\n⚠️ Your ${runs === 1 ? 'oldest pattern analysis' : `${runs} oldest pattern analyses`} didn't fit in this file. ` +
      `Everything you typed and the newer analyses are in it.`
  }
  return note
}

/**
 * Everything in this profile, as text.
 *
 * `photos: true` (the default, for backups) packs the pictures and the pattern history too.
 * `photos: false` (for device sync) sends neither: a dozen phone photos would push
 * the words past sync's size limit, so pictures travel separately (photo-sync.ts).
 *
 * If the pictures are too big for one file, the words still get saved and
 * `photos_left_out` says how many pictures didn't fit, so a screen can say so.
 */
export async function exportAllData(
  _pin?: string,
  opts: { photos?: boolean; maxPhotoBytes?: number } = {},
): Promise<string> {
  try {
    // 🔐 The Nightscout token row stays on this device: a plain export can be read by anyone holding the
    // file, and leaving the whole row out means a restore can't blank a token that's already there.
    const db = getDB(); // one person's database from start to finish, even if somebody else unlocks meanwhile
    const effectiveProfileId = typeof window !== 'undefined' ? (getNamespaceId() || '') : '';
    const allData = (await db.daily_data.toArray()).filter(r => r.subcategory !== 'nightscout-settings'
      && r.subcategory !== HOME_BUTTONS_SUBCATEGORY); // 🔘 and the key to this phone's home screen buttons is only any use on this phone
    const allTags = await db.user_tags.toArray();
    const { photos: withPhotos = true, maxPhotoBytes = maxBackupPhotoBytes() } = opts;
    const history = withPhotos ? await packPatternHistory(db) : null;
    const allImages: PackedPhoto[] = [];
    let photosLeftOut = 0;
    if (withPhotos) {
      let used = 0;
      for (const row of await db.image_blobs.toArray()) {
        if (!isRealPhoto(row)) continue; // an empty box from an old sync: nothing to save
        if (used + row.blob_data.size > maxPhotoBytes) { photosLeftOut++; continue; }
        used += row.blob_data.size;
        allImages.push(await packPhoto(row));
      }
    }

    // Which profile's small settings to pack: ALWAYS the hashed id of whoever is
    // unlocked. The `_pin` argument is ignored on purpose (older callers still
    // pass the raw PIN; it must never reach a key name or the export). With
    // nobody unlocked we skip the localStorage block entirely. (Read at the top.)

    const exportData = {
      version: '1.1',
      exported_at: getCurrentTimestamp(),
      daily_data: allData,
      user_tags: allTags,
      image_blobs: allImages,
      ...(photosLeftOut ? { photos_left_out: photosLeftOut } : {}),
      ...(history ? { pattern_snapshots: history.runs } : {}),
      ...(history?.leftOut ? { pattern_runs_left_out: history.leftOut } : {}),
      local_storage: collectSyncableLocalStorage(effectiveProfileId),
    };

    return JSON.stringify(exportData, null, 2);
  } catch (error) {
    console.error('💥 EXPORT: Failed to export data:', error);
    throw error;
  }
}

/** Saved content as an object, whether it was stored as text or not. Unreadable = null. */
function asObject(content: unknown): any {
  if (typeof content !== 'string') return content ?? null;
  try { return JSON.parse(content) } catch { return null }
}

/**
 * Import data from backup or sync payload.
 *
 * Merge strategy (fixes ConstraintError that plain bulkAdd produced —
 * Dexie primary keys are auto-increment and device-local, so both
 * devices have id:1, id:2, etc. Bulk-adding the other device's data
 * hit "Key already exists" on every row):
 *
 * - daily_data: identity = [date + category + subcategory]. Newer
 *   metadata.updated_at wins (last-writer-wins).
 * - user_tags: identity = tag_name. Newer created_at wins.
 * - image_blobs: identity = blob_key. A real picture already here is
 *   kept; an empty box is replaced (see photo-bytes.ts).
 * - pattern_snapshots: identity = run_at. Added if missing, never changed.
 *
 * Incoming device-local IDs get stripped so Dexie assigns fresh ones.
 *
 * (This is the only copy. An old unused duplicate under shared/database/, which
 * still named databases after the raw PIN, was removed in CHA-838.)
 */
export async function importData(jsonData: string, db: ChaosCommandCenterDB = getDB()): Promise<void> {
  // 🔐 `db` is one person's database, held from start to finish. An import takes seconds, and on a
  // shared device somebody else can unlock in the meantime; then this stops with an error instead
  // of writing the rest into THEIR profile. Sync passes the one it had before it went to the network.
  if (db.name !== getDB().name) throw new Error('A different profile was unlocked, so nothing was imported.');
  const importIntoId = typeof window !== 'undefined' ? getNamespaceId() : null;
  try {
    // CHA-137: validate shape before any DB write — a malformed backup must not
    // crash mid-import or pollute the store. Throws a user-facing message that
    // callers already surface via alert().
    const payload = parseAndValidateImportPayload(jsonData);

    let dailyInserted = 0, dailyUpdated = 0, dailySkipped = 0;
    let tagsInserted = 0, tagsUpdated = 0, tagsSkipped = 0;
    let blobsInserted = 0, blobsSkipped = 0;

    if (Array.isArray(payload.daily_data)) {
      for (const raw of payload.daily_data) {
        const { id: _incomingId, ...record } = raw;
        if (record.subcategory === HOME_BUTTONS_SUBCATEGORY) continue; // never ours to take from a file
        const existing = await db.daily_data
          .where('[date+category+subcategory]')
          .equals([record.date, record.category, record.subcategory])
          .first();

        if (!existing) {
          // Don't re-insert tombstoned records that were deleted before they ever arrived here
          if (!record.metadata?.deleted_at) {
            await db.daily_data.add(record);
            dailyInserted++;
          } else {
            dailySkipped++;
          }
        } else {
          const existingTime = new Date(existing.metadata?.updated_at || 0).getTime();
          const incomingTime = new Date(record.metadata?.updated_at || 0).getTime();
          if (incomingTime > existingTime) {
            if (record.metadata?.deleted_at) {
              // Incoming tombstone is newer — propagate the deletion. Garage evidence
              // takes its photos with it: deleting on one device means deleted here too.
              const gone: any = asObject(existing.content);
              // Entries from before May 2026 all share one name per day, so two devices
              // can hold two DIFFERENT entries here. The marker says which one it means;
              // if it isn't this one, leave this one alone. (builderAce's catch.)
              if (record.subcategory === 'gaslight-garage' && asObject(record.content)?.id !== gone?.id) {
                dailySkipped++;
                continue;
              }
              if (record.subcategory?.startsWith('gaslight-garage') && Array.isArray(gone?.imageKeys)) {
                for (const key of gone.imageKeys) await db.image_blobs.where('blob_key').equals(key).delete();
              }
              await db.daily_data.delete(existing.id!);
              dailyUpdated++;
            } else {
              await db.daily_data.update(existing.id!, record);
              dailyUpdated++;
            }
          } else {
            dailySkipped++;
          }
        }
      }
    }

    if (Array.isArray(payload.user_tags)) {
      for (const raw of payload.user_tags) {
        const { id: _incomingId, ...tag } = raw;
        const existing = await db.user_tags.where('tag_name').equals(tag.tag_name).first();

        if (!existing) {
          await db.user_tags.add(tag);
          tagsInserted++;
        } else {
          const existingTime = new Date(existing.created_at || 0).getTime();
          const incomingTime = new Date(tag.created_at || 0).getTime();
          if (incomingTime > existingTime) {
            await db.user_tags.update(existing.id!, tag);
            tagsUpdated++;
          } else {
            tagsSkipped++;
          }
        }
      }
    }

    if (Array.isArray(payload.image_blobs)) {
      // Older versions sent pictures as empty boxes ({}). Those get skipped here,
      // and a box already sitting in this device is replaced by the real picture.
      const got = await importPackedPhotos(payload.image_blobs, db);
      blobsInserted += got.added + got.healed;
      blobsSkipped += got.skipped;
    }

    if (Array.isArray(payload.pattern_snapshots)) {
      await restorePatternHistory(payload.pattern_snapshots, db);
    }

    // localStorage user-data section (v1.1+). Each key has a defined
    // merge strategy so concurrent edits on different devices behave
    // sensibly:
    //   - survivalCount_<pin>: max wins (counter is monotonic)
    //   - lastCheckedDate_<pin>: later date wins (string compare on YYYY-MM-DD)
    //   - survivalChecked_<pin>: take whoever has the more recent
    //     lastCheckedDate; same-date → OR (either being true wins)
    //   - selfcare-state-<pin>-<date> / gear-check-<pin>-<date> /
    //     daily-tasks-<pin>-<date>: per-date keys, incoming wins on
    //     overlap, union on date-distinct
    //   - selfcare-items-<pin> / gear-items-<pin>: merge by id
    //     (union; incoming wins for same-id duplicates) — preserves
    //     both sides' new items instead of clobbering one
    //   - schedule-<pin>: LWW, incoming wins
    let lsImported = 0;
    if (getNamespaceId() !== importIntoId) throw new Error('A different profile was unlocked, so the rest was not imported.');
    if (typeof window !== 'undefined' && importIntoId && payload.local_storage && typeof payload.local_storage === 'object') {
      // 🔑 CHA-838: re-name every incoming key for the profile unlocked right now.
      // A backup or a paired device running an OLDER version names these keys with
      // the raw PIN; writing them as-is would put the PIN back into this device's
      // storage. So: old backups still restore, and no PIN-named key is ever
      // written. Keys that aren't one of our synced families are skipped (as before).
      const incomingLs = payload.local_storage as Record<string, unknown>;
      const ls: Record<string, string> = {};
      // Two passes so that if a file holds BOTH an old-named and a new-named copy
      // of the same setting, the new-named (more recent app) one is the one kept.
      for (const alreadyNamed of [false, true]) {
        for (const [incomingKey, value] of Object.entries(incomingLs)) {
          if (typeof value !== 'string') continue;
          const key = rekeyImportedKey(incomingKey, importIntoId);
          if (!key) continue;
          if ((key === incomingKey) === alreadyNamed) ls[key] = value;
        }
      }

      // First pass: extract survival metadata so we can resolve survivalChecked
      // alongside lastCheckedDate consistently.
      const survivalDates: Record<string, { incomingDate: string; incomingChecked: string | null }> = {};
      for (const [key, value] of Object.entries(ls)) {
        const m = key.match(/^lastCheckedDate_(.+)$/);
        if (m && typeof value === 'string') {
          const profileId = m[1];
          if (!survivalDates[profileId]) survivalDates[profileId] = { incomingDate: value, incomingChecked: null };
          else survivalDates[profileId].incomingDate = value;
        }
        const m2 = key.match(/^survivalChecked_(.+)$/);
        if (m2 && typeof value === 'string') {
          const profileId = m2[1];
          if (!survivalDates[profileId]) survivalDates[profileId] = { incomingDate: '', incomingChecked: value };
          else survivalDates[profileId].incomingChecked = value;
        }
      }

      for (const [key, value] of Object.entries(ls)) {
        if (typeof value !== 'string') continue;

        // survivalCount: max wins
        if (key.startsWith('survivalCount_')) {
          const local = parseInt(localStorage.getItem(key) || '0', 10) || 0;
          const incoming = parseInt(value, 10) || 0;
          if (incoming > local) {
            localStorage.setItem(key, String(incoming));
            lsImported++;
          }
          continue;
        }

        // lastCheckedDate: later wins, and we set survivalChecked atomically
        if (key.startsWith('lastCheckedDate_')) {
          const profileId = key.slice('lastCheckedDate_'.length);
          const local = localStorage.getItem(key) || '';
          if (value > local) {
            localStorage.setItem(key, value);
            // Carry the matching survivalChecked from the incoming side
            const checkedKey = `survivalChecked_${profileId}`;
            const incomingChecked = ls[checkedKey];
            if (typeof incomingChecked === 'string') {
              localStorage.setItem(checkedKey, incomingChecked);
            }
            lsImported++;
          } else if (value === local && value !== '') {
            // Same date — survivalChecked is true if either side is true
            const checkedKey = `survivalChecked_${profileId}`;
            const localChecked = localStorage.getItem(checkedKey) === 'true';
            const incomingChecked = ls[checkedKey] === 'true';
            if (incomingChecked && !localChecked) {
              localStorage.setItem(checkedKey, 'true');
              lsImported++;
            }
          }
          continue;
        }

        // survivalChecked is handled together with lastCheckedDate above;
        // skip standalone processing so we don't clobber the linked logic.
        if (key.startsWith('survivalChecked_')) continue;

        // Dated TASK list: merge the two task arrays BY ID (union), so tasks
        // added on EITHER device survive. The old string-length heuristic
        // silently dropped the "shorter" device's tasks — that's why tasks
        // appeared not to sync. Incoming wins on a same-id conflict (matches
        // the item/routine merge below). (CHA-207)
        if (key.startsWith('daily-tasks-')) {
          const localVal = localStorage.getItem(key);
          try {
            const incoming = JSON.parse(value);
            const local = localVal ? JSON.parse(localVal) : [];
            if (Array.isArray(incoming) && Array.isArray(local)) {
              const byId = new Map<string, any>();
              for (const t of local) if (t && t.id != null) byId.set(String(t.id), t);
              for (const t of incoming) if (t && t.id != null) byId.set(String(t.id), t);
              const mergedStr = JSON.stringify(Array.from(byId.values()));
              if (mergedStr !== localVal) {
                localStorage.setItem(key, mergedStr);
                lsImported++;
              }
              continue;
            }
          } catch {
            /* malformed JSON — fall through to the length heuristic below */
          }
          if (!localVal || value.length >= localVal.length) {
            if (localVal !== value) {
              localStorage.setItem(key, value);
              lsImported++;
            }
          }
          continue;
        }

        // Other dated daily-state keys (checkbox/state maps, not id'd arrays):
        // incoming wins unless local has strictly more content. Heuristic, but
        // safe-ish for state maps. (Improving these is a follow-up.)
        if (
          key.startsWith('selfcare-state-') ||
          key.startsWith('gear-check-')
        ) {
          const localVal = localStorage.getItem(key);
          if (!localVal || value.length >= localVal.length) {
            if (localVal !== value) {
              localStorage.setItem(key, value);
              lsImported++;
            }
          }
          continue;
        }

        // Item-definition lists + Routines (0.5.2): merge by id. Union — a
        // routine/item built on either device survives; incoming wins on a
        // same-id conflict. (Known limitation, same as hidden-trackers below:
        // a routine deleted on one device can resurrect on next sync from a
        // device that still has it. Acceptable — errs toward never losing work.)
        if (key.startsWith('selfcare-items-') || key.startsWith('gear-items-') || key.startsWith('chaos-routines-')) {
          try {
            const localRaw = localStorage.getItem(key);
            const localArr = localRaw ? JSON.parse(localRaw) : [];
            const incomingArr = JSON.parse(value);
            if (Array.isArray(localArr) && Array.isArray(incomingArr)) {
              const byId = new Map<string, any>();
              for (const item of localArr) {
                if (item && typeof item.id !== 'undefined') byId.set(String(item.id), item);
              }
              for (const item of incomingArr) {
                if (item && typeof item.id !== 'undefined') byId.set(String(item.id), item);
              }
              const merged = Array.from(byId.values());
              const mergedJson = JSON.stringify(merged);
              if (mergedJson !== localRaw) {
                localStorage.setItem(key, mergedJson);
                lsImported++;
              }
            }
          } catch {
            // Malformed — fall back to LWW
            localStorage.setItem(key, value);
            lsImported++;
          }
          continue;
        }

        // Hidden custom trackers: union merge (no LWW timestamp on this
        // key — if a tracker is hidden on either device, keep it hidden;
        // explicit unhide flows through the same import path on the
        // device where the user took the action because the array no
        // longer contains that id and the OTHER device's array does, so
        // union would re-hide. Accept that limitation: unhide actions
        // win locally until the next manual sync from the unhide-side
        // device, which carries the smaller set forward).
        if (key.startsWith('chaos-custom-trackers-hidden-')) {
          try {
            const localRaw = localStorage.getItem(key);
            const localArr = localRaw ? JSON.parse(localRaw) : [];
            const incomingArr = JSON.parse(value);
            if (Array.isArray(localArr) && Array.isArray(incomingArr)) {
              const merged = Array.from(new Set([
                ...localArr.filter((x: unknown): x is string => typeof x === 'string'),
                ...incomingArr.filter((x: unknown): x is string => typeof x === 'string'),
              ]));
              const mergedJson = JSON.stringify(merged);
              if (mergedJson !== localRaw) {
                localStorage.setItem(key, mergedJson);
                lsImported++;
              }
            }
          } catch {
            localStorage.setItem(key, value);
            lsImported++;
          }
          continue;
        }

        // Singletons (schedule): LWW
        if (key.startsWith('schedule-')) {
          if (localStorage.getItem(key) !== value) {
            localStorage.setItem(key, value);
            lsImported++;
          }
          continue;
        }

        // Per-tracker celebration opt-out: LWW. Small JSON array of tracker
        // ids; users edit it deliberately on whichever device they happen to
        // be on, and the most recent edit reflects intent.
        if (key.startsWith('chaos-celebration-disabled-')) {
          if (localStorage.getItem(key) !== value) {
            localStorage.setItem(key, value);
            lsImported++;
          }
          continue;
        }

        // Unknown key (shouldn't happen since we control the export
        // allowlist, but tolerate forward-compat additions): skip.
      }
    }

    console.log(
      `📦 IMPORT: daily_data ${dailyInserted}+${dailyUpdated}~${dailySkipped}=, ` +
      `tags ${tagsInserted}+${tagsUpdated}~${tagsSkipped}=, ` +
      `blobs ${blobsInserted}+0~${blobsSkipped}=, ` +
      `localStorage ${lsImported} keys updated`
    );
  } catch (error) {
    console.error('💥 IMPORT: Failed to import data:', error);
    throw error;
  }
}

/**
 * Clear all data (for testing/reset purposes)
 */
export async function clearAllData(): Promise<void> {
  try {
    await db.daily_data.clear();
    await db.user_tags.clear();
    await db.image_blobs.clear();
    console.log('🗑️ CLEAR: All data cleared');
  } catch (error) {
    console.error('💥 CLEAR: Failed to clear data:', error);
    throw error;
  }
}
