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
 * DEXIE DATABASE SETUP
 * 
 * Unified database using Dexie wrapper for IndexedDB.
 * Date-first hierarchical storage for all app data.
 * 
 * ARCHITECTURE:
 * - One main table with date-first keys
 * - Categories: calendar, tracker, journal, user, etc.
 * - Subcategories: monthly, pain, main, demographics, etc.
 * - User-controlled tag system for advanced filtering
 */

import Dexie, { Table } from 'dexie';
import {
  getNamespaceId,
  isNamespaceId,
  hasSessionKey,
  encryptValue,
  decryptValue,
  isEncrypted,
  clearSessionKey,
  clearNamespacePointer,
} from './session-crypto';
import { homeButtons } from '../widget/bridge';
import { readMailboxRow } from '../widget/mailbox-row';
import { eraseMailbox } from '../widget/leftovers';

// ============================================================================
// DATABASE INTERFACES
// ============================================================================

export interface DailyDataRecord {
  id?: number;
  date: string;           // '2025-06-16' - Primary organizational key
  category: string;       // 'calendar', 'tracker', 'journal', 'user'
  subcategory: string;    // 'monthly', 'pain', 'main', 'demographics'
  content: any;           // JSON content - flexible structure
  images?: string[];      // Array of image blob keys (for IndexedDB blob storage)
  tags?: string[];        // User-defined tags for searching
  metadata?: {
    created_at: string;
    updated_at: string;
    user_id?: string;
    version?: number;
    deleted_at?: string; // tombstone for sync propagation — soft delete instead of hard delete
  };
}

export interface UserTag {
  id?: number;
  tag_name: string;
  color?: string;
  category_restrictions?: string[];  // Which categories this tag can appear in
  is_hidden?: boolean;              // Hide from main views
  is_system?: boolean;              // System tags can't be deleted by user
  behavior?: 'none' | 'exclude_analytics' | 'suppress_alerts';  // Analytics behavior
  created_at: string;
  updated_at: string;
}

export interface ImageBlob {
  id?: number;
  blob_key: string;       // Unique key for referencing
  blob_data: Blob;        // Actual image data
  filename?: string;
  mime_type: string;
  size: number;
  created_at: string;
  linked_records?: string[]; // Which daily_data records use this image
}

// ============================================================================
// DEXIE DATABASE CLASS
// ============================================================================

// Pattern snapshot — persisted output of pattern engine runs
export interface PatternSnapshot {
  id?: number
  run_at: string  // ISO timestamp
  window_days: number  // analysis window
  insight_count: number
  high_priority_count: number
  snapshot_json: string  // serialized AnalysisResult — the full run output
  summary: string  // human-readable one-liner
  is_auto: boolean  // auto-snapshot vs user-triggered
}

// ============================================================================
// AT-REST ENCRYPTION (DBCore middleware) — see session-crypto.ts for the model.
// ============================================================================

const DEFAULT_DB_NAME = 'ChaosCommandCenterDB'; // the no-profile / pre-login DB (not encrypted)

/**
 * 📦 Name of the "parked" database for a profile. Only used by the one-time legacy
 * migration (migrate-to-encrypted.ts) in the rare case where an old PIN-named
 * database still holds real data AND the profile's current database also holds
 * data, so the two can't simply be merged. The old data is moved here (encrypted,
 * nothing dropped) so the PIN-named database can go away without losing a row.
 */
export function parkedLegacyNamespace(namespace: string): string {
  return `legacy_${namespace}`;
}

/** The only shapes a profile database name may take: `<hash>` or `legacy_<hash>`. */
function isAllowedDbNamespace(ns: string): boolean {
  const bare = ns.startsWith('legacy_') ? ns.slice('legacy_'.length) : ns;
  return isNamespaceId(bare);
}

/**
 * Which fields on which tables hold sensitive content that must be encrypted at
 * rest. Index keys (date/category/subcategory/tags) are intentionally left
 * plaintext — IndexedDB queries need them (the standard index-preserving tradeoff).
 * Store-AGNOSTIC by design: the same field list drives the future SQLite tier, so
 * encrypted blobs move between stores without re-encryption.
 * (image_blobs binary + user_tags are v1-excluded; tracked as fast-follows.)
 */
const ENCRYPTED_FIELDS: Record<string, string[]> = {
  daily_data: ['content'],
  pattern_snapshots: ['snapshot_json'],
};

/** 🔍 Records the REAL reason a save failed, where a device with no console can
 *  still reach it (Ace, 2026-07-24 — the iPad save bug).
 *
 *  Every tracker's catch shows a generic "Failed to save X" toast and
 *  console.errors the actual cause, which is unreachable on exactly the device
 *  where the bug lives.
 *
 *  KEPT after `DebugErrorBanner` was deleted on 2026-08-02. The banner was the
 *  temporary part — an always-mounted red bar that shipped to production for
 *  nine days and eventually surfaced an unrelated ACL error to a user mid-task.
 *  This function is not that: it writes one localStorage key and displays
 *  nothing, so it costs nothing and keeps the diagnosis retrievable. Read it
 *  with `localStorage.getItem('chaos-last-save-error')`. */
// Keep the last save-error summary strictly in memory (error class only, never
// written to unencrypted localStorage). Also clears any legacy copy on disk.
let _lastSaveError: string | null = null;
export function getLastSaveError(): string | null { return _lastSaveError; }

function recordSaveFailure(where: string, err: unknown): void {
  const errName = err instanceof Error ? err.name : 'Error';
  _lastSaveError = `[${where}] ${errName}`;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('chaos-last-save-error');
    }
  } catch { /* ignore */ }
}

async function encryptRow(row: any, fields: string[], encrypted: boolean): Promise<any> {
  if (!row || !encrypted) return row;
  if (!hasSessionKey()) {
    // HARD GUARD: never silently write plaintext into a profile DB. This is the
    // exact bug from the old (unwired) FieldLevelEncryption hook, done right.
    const e = new Error(
      'session-crypto: refusing to write to an encrypted profile with no key ' +
      '(is the profile unlocked?). Nothing was written.'
    );
    recordSaveFailure('encryptRow/no-key', e);
    throw e;
  }
  const out = { ...row };
  for (const f of fields) {
    if (out[f] !== undefined && !isEncrypted(out[f])) {
      try {
        out[f] = await encryptValue(out[f]);
      } catch (err) {
        // The OTHER way this path dies: the key exists but WebCrypto fails.
        // Distinguishing "no key" from "encrypt threw" is the whole question.
        recordSaveFailure(`encryptValue/field:${f}`, err);
        throw err;
      }
    }
  }
  return out;
}

async function decryptRow(row: any, fields: string[]): Promise<any> {
  if (!row) return row;
  let out = row;
  for (const f of fields) {
    if (isEncrypted(out[f])) {
      if (out === row) out = { ...row }; // copy-on-write only when needed
      out[f] = await decryptValue(out[f]);
    }
  }
  return out;
}

/**
 * Install transparent encryption. Handles the async-clean DBCore paths —
 * mutate (write), get/getMany/query (indexed reads = the overwhelming majority).
 *
 * NOT handled: openCursor. WebCrypto decryption is async but a DBCore cursor's
 * `.value` is a synchronous getter — they're fundamentally incompatible. So
 * cursor-driven reads (.filter()/.each()/un-indexed .orderBy()) would surface
 * ciphertext. Because ciphertext is TAGGED ('enc:v1:'), any such site is loud and
 * obvious (content literally reads "enc:v1:…") rather than silently wrong. The few
 * app sites that cursor over content (e.g. searchByContent) are converted to
 * toArray()+JS-filter so they ride the decrypting query() path instead.
 */
/**
 * 🚪 Keep the database's door open while we encrypt or decrypt.
 *
 * A database transaction closes itself as soon as nobody is asking it anything. Encrypting takes a
 * moment, and in that moment Safari's engine (iPad, Mac, Linux) closes it, so the save fails with
 * TransactionInactiveError: that was the iPad save bug. Chrome's engine (Windows, Android) happens
 * to wait. Dexie.waitFor keeps asking small questions until the work is done.
 */
function holdOpen<T>(work: () => Promise<T>): Promise<T> {
  return Dexie.currentTransaction ? (Dexie.waitFor(work()) as unknown as Promise<T>) : work();
}

function installEncryptionMiddleware(db: Dexie, encrypted: boolean): void {
  db.use({
    stack: 'dbcore',
    name: 'chaos-at-rest-encryption',
    create(down) {
      return {
        ...down,
        table(tableName: string) {
          const table = down.table(tableName);
          const fields = ENCRYPTED_FIELDS[tableName];
          if (!fields) return table;
          return {
            ...table,
            mutate: async (req: any) => {
              if ((req.type === 'add' || req.type === 'put') && Array.isArray(req.values)) {
                const values = await holdOpen(() => Promise.all(
                  req.values.map((v: any) => encryptRow(v, fields, encrypted))
                ));
                return table.mutate({ ...req, values });
              }
              return table.mutate(req);
            },
            get: async (req: any) => { const row = await table.get(req); return holdOpen(() => decryptRow(row, fields)); },
            getMany: async (req: any) => {
              const rows = await table.getMany(req);
              return holdOpen(() => Promise.all(rows.map((r: any) => decryptRow(r, fields))));
            },
            query: async (req: any) => {
              const res = await table.query(req);
              const result = await holdOpen(() => Promise.all(res.result.map((r: any) => decryptRow(r, fields))));
              return { ...res, result };
            },
          };
        },
      };
    },
  });
}

export class ChaosCommandCenterDB extends Dexie {
  // Main data table - everything organized by date first
  daily_data!: Table<DailyDataRecord>;

  // User-controlled tag system
  user_tags!: Table<UserTag>;

  // Image blob storage
  image_blobs!: Table<ImageBlob>;

  // Pattern engine snapshots (v0.4.6+ — persistence + history view)
  pattern_snapshots!: Table<PatternSnapshot>;

  constructor(namespace?: string) {
    // DB name is derived from the HASHED namespace (session-crypto), never the raw
    // PIN. `namespace` is already the SHA-256-based id (see getNamespaceId /
    // namespaceForPin); undefined = the pre-login/default DB.
    //
    // 🛑 ENFORCED, not just promised (CHA-838): a comment said "never the raw PIN"
    // while one caller was quietly passing the raw PIN, which created a database
    // literally named after it. So the name is now checked here, at the only door.
    // Anything that isn't one of our hashed ids is refused before a database exists.
    if (namespace !== undefined && namespace !== '' && !isAllowedDbNamespace(namespace)) {
      throw new Error(
        'Refusing to open a profile database: the name given is not a hashed profile id. ' +
        '(Pass namespaceForPin(pin) or nothing at all. Never the PIN itself.)'
      );
    }
    const dbName = namespace ? `ChaosCommand_${namespace}` : DEFAULT_DB_NAME;
    super(dbName);

    // Transparent at-rest encryption for every profile DB (not the default one).
    installEncryptionMiddleware(this, dbName !== DEFAULT_DB_NAME);

    this.version(1).stores({
      // Main data table with compound indexes for efficient queries
      daily_data: '++id, date, [date+category], [date+category+subcategory], category, subcategory, *tags, metadata.created_at',

      // User tag management
      user_tags: '++id, tag_name, *category_restrictions, is_hidden, created_at',

      // Image blob storage
      image_blobs: '++id, blob_key, mime_type, size, created_at, *linked_records'
    });

    // v2: add pattern_snapshots table (Dexie migrates additively — no data loss)
    this.version(2).stores({
      daily_data: '++id, date, [date+category], [date+category+subcategory], category, subcategory, *tags, metadata.created_at',
      user_tags: '++id, tag_name, *category_restrictions, is_hidden, created_at',
      image_blobs: '++id, blob_key, mime_type, size, created_at, *linked_records',
      pattern_snapshots: '++id, run_at, window_days, is_auto'
    });
  }
}

// ============================================================================
// DATABASE INSTANCE - PIN-based multi-user support
// ============================================================================

let _db: ChaosCommandCenterDB | null = null;
let _currentNs: string | null = null;

/**
 * Get the Dexie instance for a profile NAMESPACE (the hashed id, not a raw PIN).
 * With no argument it resolves the CURRENT session's namespace (getNamespaceId),
 * which reads the in-memory session or the persisted hash pointer — same
 * resolution the `db` proxy uses, so getDB() and `db` never diverge. (CHA-258
 * class bug — a getDB/proxy mismatch made every tracker's delete hit the wrong DB.)
 * Callers needing a SPECIFIC other profile pass a namespace from namespaceForPin().
 */
export const getDB = (namespace?: string): ChaosCommandCenterDB => {
  if (typeof window === 'undefined') {
    throw new Error('Database can only be accessed on the client side');
  }

  const effectiveNs = namespace ?? getNamespaceId();

  // If namespace changed (including to/from null), close old DB and create new instance
  if (effectiveNs !== _currentNs || !_db || !_db.isOpen()) {
    if (_db && _db.isOpen()) {
      _db.close();
    }
    _db = new ChaosCommandCenterDB(effectiveNs || undefined);
    _currentNs = effectiveNs;
  }

  return _db;
};

/** Force-close the current DB instance (call on logout) */
export const closeDB = (): void => {
  if (_db) {
    _db.close();
    _db = null as any;
    _currentNs = null;
  }
};

/**
 * Permanently delete ONE profile's data: the one named, and only while it's the one logged in.
 *
 * 🛑 It must be told WHOSE (Nova's find): it used to look up "whoever is logged in" at the last moment. If
 * somebody else unlocked while "are you sure?" was on the screen, it would have deleted THEIRS.
 *
 * Deliberately scoped to ONE PIN. Profiles are separate people: deleting your own data must never
 * touch another PIN on the same device (e.g. a parent must not be able to wipe their kid's profile).
 * So this drops exactly `ChaosCommand_<currentPin>` and nothing else. There is no undo, no backup —
 * it's the honest replacement for the old disguised "overwrite with decoy data" approach: a user who
 * wants their OWN data gone gets it actually gone, while everyone else's stays put.
 *
 * NOTE: IndexedDB is per-device. If THIS profile syncs phone↔desktop, the user must run this on BOTH
 * devices — the UI says so loudly. We can't reach the other device; there is no server in between.
 *
 * 🧹 HOW IT KEEPS ITS WORD (1.1.2, Nova's find): it used to ask the browser to remove the database, and
 * if another window was holding that database open, it said "Done" anyway. Nothing had been erased. So now:
 *   1. Empty every table and COUNT that it's really empty. Another open window can't stop this part.
 *   2. Then remove the small per-profile things kept outside the database (daily tasks, routines,
 *      schedule, survival count...). Those used to stay behind.
 *   3. Then remove the empty database. If another window holds it, wait a moment for it to let go.
 * If step 1 can't finish, this throws, and the screen says the delete did NOT happen.
 *
 * Returns the database name, and `openElsewhere: true` when the rows are gone but another window still
 * holds the empty shell.
 * Throws, touching nothing, if that profile isn't the one logged in.
 *
 * 📱 `buttonsLeft: true` = the entries are gone, but this phone's home screen buttons for the profile
 * couldn't be erased. (Android only. Everywhere else there are none, and it's never set.)
 */
export interface ProfileDeleteResult { dbName: string; openElsewhere: boolean; buttonsLeft?: boolean }

export async function deleteProfile(ns: string, waitForOtherWindowsMs = 3000): Promise<ProfileDeleteResult> {
  if (typeof window === 'undefined') throw new Error('deleteProfile is client-only');
  if (!isNamespaceId(ns) || getNamespaceId() !== ns) {
    throw new Error('A different profile is unlocked now, so nothing was deleted.');
  }

  const dbName = `ChaosCommand_${ns}`;

  // 🔘 Home screen buttons: find out which mailbox is this profile's while we can still read it.
  const phone = homeButtons();
  let buttons: string | null = null, buttonsUnknown = false;
  if (phone) {
    // A row we can't read must not stand in the way of deleting. It gets said out loud instead.
    try { buttons = (await readMailboxRow(getDB()))?.box ?? null } catch { buttonsUnknown = true }
    if (getNamespaceId() !== ns) throw new Error('A different profile is unlocked now, so nothing was deleted.');
  }
  clearSessionKey(); // from here on, nothing in this window can save into the profile
  closeDB();

  // "Delete my data" has to mean ALL of it: if the legacy migration ever parked old rows for this
  // profile (see parkedLegacyNamespace), they go too. Empty BOTH before removing either.
  const namespaces = [ns, parkedLegacyNamespace(ns)];
  for (const each of namespaces) await emptyProfileDatabase(each);

  // The rows are gone, so now forget the profile. Other windows showing it hear this and lock
  // themselves (see components/app-wrapper.tsx), which also makes them let go of the database.
  if (getNamespaceId() === ns) clearNamespacePointer(); // (unless somebody else signed in meanwhile)
  forgetProfileKeys(ns);

  // Only now that the entries are really gone: if erasing them had failed, waiting taps would still matter.
  const buttonsLeft = buttonsUnknown || (!!phone && !!buttons && !(await eraseMailbox(phone, buttons)));

  let openElsewhere = false;
  for (const each of namespaces) {
    if (!(await removeDatabase(`ChaosCommand_${each}`, waitForOtherWindowsMs))) openElsewhere = true;
  }
  return { dbName, openElsewhere, ...(buttonsLeft ? { buttonsLeft } : {}) };
}

/** Empty every table of one profile database, and count to be sure. Throws if any row is still there. */
async function emptyProfileDatabase(namespace: string): Promise<void> {
  const name = `ChaosCommand_${namespace}`;
  if (!(await Dexie.exists(name))) return; // opening it would create it
  const target = new ChaosCommandCenterDB(namespace);
  try {
    await target.open();
    // All tables or none: a half-erased profile would be the worst answer.
    await target.transaction('rw', target.tables, async () => {
      for (const table of target.tables) await table.clear();
    });
    for (const table of target.tables) {
      if ((await table.count()) > 0) {
        throw new Error('Something is still writing to this profile. Close any other Chaos Command windows and try again.');
      }
    }
  } finally {
    target.close();
  }
}

/** Ask the browser to remove a database. true = gone, false = another window still holds it. */
function removeDatabase(name: string, waitMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(new Error('Your entries were erased, but the empty database could not be removed. Restart the app and try again.'));
    // Not a failure and not a success: the request stays in line until the other window lets go.
    req.onblocked = () => { setTimeout(() => resolve(false), waitMs); };
  });
}

/** Remove everything this profile keeps in localStorage. Its hashed id is in every one of those names. */
function forgetProfileKeys(ns: string): void {
  const mine: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.includes(ns)) mine.push(key);
  }
  mine.forEach(key => localStorage.removeItem(key));
}

// Resolves to the current session's profile DB (by hashed namespace) on every access.
export const db = new Proxy({} as ChaosCommandCenterDB, {
  get(target, prop) {
    return getDB()[prop as keyof ChaosCommandCenterDB];
  }
});

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Generate a unique key for date/category/subcategory combination
 */
export function generateDataKey(date: string, category: string, subcategory: string): string {
  return `${date}-${category}-${subcategory}`;
}

/**
 * Parse a data key back into components
 */
export function parseDataKey(key: string): { date: string; category: string; subcategory: string } {
  const [date, category, subcategory] = key.split('-', 3);
  return { date, category, subcategory };
}

// The person's own calendar day. Lives in lib/utils/local-day.ts so files that must
// not load the database can use the very same function.
export { formatDateForStorage } from '../utils/local-day';

/**
 * Get current timestamp in ISO format
 */
export function getCurrentTimestamp(): string {
  return new Date().toISOString();
}

// ============================================================================
// CATEGORY CONSTANTS
// ============================================================================

export const CATEGORIES = {
  CALENDAR: 'calendar',
  TRACKER: 'tracker',
  JOURNAL: 'journal',
  USER: 'user',
  PLANNING: 'planning',
  HEALTH: 'health',
  DAILY: 'daily'
} as const;

export const SUBCATEGORIES = {
  // Calendar
  MONTHLY: 'monthly',
  WEEKLY: 'weekly', 
  DAILY: 'daily',
  
  // Journal
  MAIN: 'main',
  BRAIN_DUMP: 'brain-dump',
  THERAPY: 'therapy',
  GRATITUDE_WINS: 'gratitude-wins',
  CREATIVE: 'creative',
  DAILY_PROMPTS: 'daily-prompts',
  
  // User
  DEMOGRAPHICS: 'demographics',
  PROVIDERS: 'providers',
  APPOINTMENTS: 'appointments',
  MEDICAL_EVENTS: 'medical-events', // 🏥 Medical timeline events
  SETTINGS: 'settings',
  
  // Health Trackers (examples - will expand)
  PAIN: 'pain',
  SLEEP: 'sleep',
  MOOD: 'mood',
  SYMPTOMS: 'symptoms',
  MEDICATIONS: 'medications'
} as const;

// ============================================================================
// DATABASE INITIALIZATION
// ============================================================================

/**
 * Initialize database and handle any migrations
 */
export async function initializeDatabase(namespace?: string): Promise<void> {
  try {
    console.log('🗃️ DEXIE: Starting database initialization...');

    const database = getDB(namespace);

    // Handle Chrome UnknownError with retry logic
    let retries = 3;
    while (retries > 0) {
      try {
        await database.open();
        console.log('🗃️ DEXIE: Database opened successfully');
        break;
      } catch (openError: any) {
        retries--;
        console.log(`🔄 DEXIE: Retry attempt ${4 - retries}/3 due to:`, openError.name);

        if (retries === 0) {
          // Last attempt failed, but continue anyway
          console.log('⚠️ DEXIE: Database open failed after retries, but continuing...');
          console.log('🔧 DEXIE: This is often a Chrome/Electron IndexedDB quirk that resolves itself');
          break;
        }

        // Wait a bit before retry
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    await ensureDefaultTags();

    console.log('🎯 DEXIE: Database initialization complete!');

  } catch (error) {
    console.error('💥 DEXIE: Database initialization failed:', error);
    // Don't throw - let the app continue
    console.log('🔧 DEXIE: Continuing despite error - database operations may still work');
  }
}

/**
 * Create default user tags if none exist
 */
async function ensureDefaultTags(): Promise<void> {
  // Check if system tags already exist (by name, not count — user may have custom tags)
  const nopeExists = await db.user_tags.where('tag_name').equals('NOPE').count();
  const iKnowExists = await db.user_tags.where('tag_name').equals('I KNOW').count();

  const now = getCurrentTimestamp();

  if (nopeExists === 0) {
    await db.user_tags.add({
      tag_name: 'NOPE',
      color: '#EF4444',
      category_restrictions: [],
      is_hidden: false,
      is_system: true,
      behavior: 'exclude_analytics',
      created_at: now,
      updated_at: now
    });
    console.log('🏷️ DEXIE: Created system tag NOPE (exclude from analytics/reports)');
  }

  if (iKnowExists === 0) {
    await db.user_tags.add({
      tag_name: 'I KNOW',
      color: '#F59E0B',
      category_restrictions: [],
      is_hidden: false,
      is_system: true,
      behavior: 'suppress_alerts',
      created_at: now,
      updated_at: now
    });
    console.log('🏷️ DEXIE: Created system tag I KNOW (log but suppress nags)');
  }
}
