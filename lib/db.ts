import fs from 'fs';
import path from 'path';
import { CusDecRecord, Settings, Stats } from './types';
import { getSupabase, isSupabaseConfigured } from './supabase';
import { isLocalStorageOnly } from './storage';
import { attachTallyFlagToRecord, attachTallyFlags } from './organizationRegistry';

const DATA_DIR = path.join(process.cwd(), 'data');
const RECORDS_FILE = path.join(DATA_DIR, 'records.json');
const STATS_HISTORY_FILE = path.join(DATA_DIR, 'stats_history.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (err: any) {
  console.warn(`[Local DB Directory Init]: ${err.message}`);
}

const DEFAULT_SETTINGS: Settings = {
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiBackupApiKey: process.env.GEMINI_BACKUP_API_KEY || '',
  geminiApiKey3: process.env.GEMINI_API_KEY_3 || '',
  customApiKey: '',
  useCustomApiKey: false,
  useLocalOcr: false,
  geminiModel: 'gemini-2.5-flash-lite',
  autoVerifyThreshold: 90,
  workerConcurrency: 3,
  consignorConsigneeMode: 'both',
  preserveLeadingZeros: true
};

function readJsonFile<T>(filePath: string, defaultValue: T): T {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(raw);
    }
  } catch (err: any) {
    console.error(`Error reading ${filePath}:`, err.message);
  }
  return defaultValue;
}

function writeJsonFile<T>(filePath: string, data: T): void {
  try {
    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);
  } catch (err: any) {
    console.error(`Error writing ${filePath}:`, err.message);
  }
}

const HISTORICAL_SEED_FILE = path.join(process.cwd(), 'scripts', 'historical_records_nov16_nov17.json');

function ensureHistoricalRecords(existing: CusDecRecord[]): CusDecRecord[] {
  if (!fs.existsSync(HISTORICAL_SEED_FILE)) return existing;
  try {
    const raw = fs.readFileSync(HISTORICAL_SEED_FILE, 'utf8');
    const historical: CusDecRecord[] = JSON.parse(raw);
    if (!Array.isArray(historical) || historical.length === 0) return existing;

    const existingIds = new Set(existing.map((r) => r.id));
    const existingRefs = new Set(
      existing.map((r) => `${r.customsRefNumber || ''}_${r.greenStampNumber || ''}_${(r.createdAt || '').slice(0, 10)}`)
    );

    let added = 0;
    for (const r of historical) {
      const refKey = `${r.customsRefNumber || ''}_${r.greenStampNumber || ''}_${(r.createdAt || '').slice(0, 10)}`;
      if (!existingIds.has(r.id) && !existingRefs.has(refKey)) {
        existing.push(r);
        existingIds.add(r.id);
        added++;
      }
    }
    if (added > 0) {
      existing.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      writeJsonFile(RECORDS_FILE, existing);
      console.log(`[DB Init]: Successfully merged ${added} historical Nov 16/17 records. Total records: ${existing.length}`);
    }
  } catch (err: any) {
    console.warn('[DB Init Historical Sync Warning]:', err.message);
  }
  return existing;
}

// In-memory cache
let recordsCache: CusDecRecord[] = ensureHistoricalRecords(readJsonFile<CusDecRecord[]>(RECORDS_FILE, []));
let statsHistoryCache: CusDecRecord[] = readJsonFile<CusDecRecord[]>(STATS_HISTORY_FILE, []);
let settingsCache: Settings = { ...DEFAULT_SETTINGS, ...readJsonFile<Partial<Settings>>(SETTINGS_FILE, {}) };

// Supabase sync tracking
let isSupabaseInitialized = false;
let syncPromise: Promise<void> | null = null;

async function safeSupabaseExec(action: () => PromiseLike<any>, context: string): Promise<void> {
  try {
    const res = await action();
    if (res && res.error) {
      console.warn(`[Supabase ${context} Error]:`, res.error.message);
    }
  } catch (err: any) {
    console.warn(`[Supabase ${context} Exception]:`, err.message);
  }
}

function recordToRow(r: CusDecRecord) {
  return {
    id: r.id,
    filename: r.filename,
    image_url: r.imageUrl,
    original_name: r.originalName || null,
    file_hash: r.fileHash || null,
    green_stamp_number: r.greenStampNumber || '000000',
    customs_ref_number: r.customsRefNumber || 'UNKNOWN',
    customs_date: r.customsDate || null,
    consignee_name: r.consigneeName || 'UNKNOWN',
    consignee_tin: r.consigneeTIN || null,
    declarant_name: r.declarantName || 'NOT SPECIFIED',
    declarant_tin: r.declarantTIN || null,
    bl_number: r.blNumber || null,
    packages_count: r.packagesCount || null,
    goods_description: r.goodsDescription || null,
    confidence: r.confidence || 0,
    status: r.status || 'NEEDS_REVIEW',
    issues: r.issues || [],
    bounding_boxes: r.boundingBoxes || null,
    manual_correction: r.manualCorrection || false,
    macro_zoom_applied: r.macroZoomApplied || false,
    matched_master_name: r.matchedMasterName || null,
    merge_count: r.mergeCount || 1,
    created_at: r.createdAt || new Date().toISOString(),
    updated_at: r.updatedAt || new Date().toISOString()
  };
}

function rowToRecord(row: any): CusDecRecord {
  const issues = Array.isArray(row.issues) ? row.issues : [];
  const isDuplicate = Boolean(row.is_duplicate);
  return {
    id: row.id,
    filename: row.filename,
    imagePath: row.image_url,
    imageUrl: row.image_url,
    originalName: row.original_name || undefined,
    fileHash: row.file_hash || null,
    greenStampNumber: row.green_stamp_number || '000000',
    customsRefNumber: row.customs_ref_number || 'UNKNOWN',
    customsDate: row.customs_date || '',
    consigneeName: row.consignee_name || 'UNKNOWN',
    consigneeTIN: row.consignee_tin || '',
    declarantName: row.declarant_name || 'NOT SPECIFIED',
    declarantTIN: row.declarant_tin || '',
    blNumber: row.bl_number || '',
    packagesCount: row.packages_count || '',
    goodsDescription: row.goods_description || '',
    confidence: Number(row.confidence || 0),
    status: row.status || 'NEEDS_REVIEW',
    issues,
    boundingBoxes: row.bounding_boxes || null,
    manualCorrection: Boolean(row.manual_correction),
    macroZoomApplied: Boolean(row.macro_zoom_applied),
    matchedMasterName: row.matched_master_name || null,
    isDuplicate,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    mergeCount: row.merge_count || 1
  };
}

/**
 * Initialize and sync in-memory cache with Supabase database (if configured and not in local mode)
 */
export async function initSupabaseSync(force = false): Promise<void> {
  if (isLocalStorageOnly()) return;
  if (!isSupabaseConfigured()) return;
  if (!force && isSupabaseInitialized) return;
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    const supabase = getSupabase();
    if (!supabase) return;

    try {
      const { data: recordsData, error: recError } = await supabase
        .from('cusdec_records')
        .select('*')
        .order('created_at', { ascending: false });

      if (!recError && recordsData) {
        recordsCache = recordsData.map(rowToRecord);
        syncLedgerDuplicateFlags();
      }

      const { data: settingsData, error: setError } = await supabase
        .from('app_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      if (!setError && settingsData) {
        settingsCache = {
          geminiApiKey: settingsData.gemini_api_key || settingsCache.geminiApiKey,
          geminiBackupApiKey: settingsData.gemini_backup_api_key || settingsCache.geminiBackupApiKey,
          geminiApiKey3: settingsData.gemini_api_key_3 || settingsCache.geminiApiKey3 || process.env.GEMINI_API_KEY_3 || '',
          geminiModel: settingsData.gemini_model || settingsCache.geminiModel,
          autoVerifyThreshold: settingsData.auto_verify_threshold || settingsCache.autoVerifyThreshold,
          workerConcurrency: settingsData.worker_concurrency || settingsCache.workerConcurrency,
          consignorConsigneeMode: settingsData.consignor_consignee_mode || settingsCache.consignorConsigneeMode,
          preserveLeadingZeros: settingsData.preserve_leading_zeros !== undefined ? settingsData.preserve_leading_zeros : settingsCache.preserveLeadingZeros
        };
      }

      isSupabaseInitialized = true;
    } catch (err: any) {
      console.warn('[Supabase Sync Warning]:', err.message);
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

let lastFreshSyncAt = 0;
const FRESH_SYNC_TTL_MS = 10_000;

export async function getFreshRecords(): Promise<CusDecRecord[]> {
  if (isLocalStorageOnly()) {
    recordsCache = readJsonFile<CusDecRecord[]>(RECORDS_FILE, []);
  } else {
    const now = Date.now();
    if (recordsCache.length === 0 || now - lastFreshSyncAt > FRESH_SYNC_TTL_MS) {
      if (recordsCache.length === 0) {
        // Never hang page load if Supabase is slow/unreachable: cap cold-start sync at 3s
        await Promise.race([
          initSupabaseSync(true),
          new Promise<void>((resolve) => setTimeout(resolve, 3000)),
        ]);
        lastFreshSyncAt = Date.now();
      } else {
        lastFreshSyncAt = now;
        void initSupabaseSync(true).catch(console.error);
      }
    }
  }
  return attachTallyFlags(recordsCache);
}

// Background sync on startup if Supabase is active and not in local mode
if (isSupabaseConfigured() && !isLocalStorageOnly()) {
  initSupabaseSync().catch(console.error);
}

// High-speed debounced disk persistence for local mode
let saveDebounceTimer: NodeJS.Timeout | null = null;

function stripTransientFields(records: CusDecRecord[]): CusDecRecord[] {
  return records.map(({ tallyFlag, ...rest }) => rest);
}

export function scheduleRecordsSave(): void {
  if (saveDebounceTimer) return;
  saveDebounceTimer = setTimeout(() => {
    saveDebounceTimer = null;
    writeJsonFile(RECORDS_FILE, stripTransientFields(recordsCache));
  }, 150);
}

export function flushRecordsSync(): void {
  if (saveDebounceTimer) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
  }
  writeJsonFile(RECORDS_FILE, stripTransientFields(recordsCache));
}

if (typeof process !== 'undefined') {
  process.on('beforeExit', flushRecordsSync);
}

export function getRecords(): CusDecRecord[] {
  return attachTallyFlags(recordsCache);
}

export function getRecordById(id: string): CusDecRecord | undefined {
  const found = recordsCache.find(r => r.id === id);
  return found ? attachTallyFlagToRecord(found) : undefined;
}

function getCleanOriginalName(filename?: string): string {
  if (!filename) return '';
  return path.basename(filename)
    .replace(/^(zip|doc|sample)_\d+_/, '')
    .trim();
}

/**
 * Strict declaration duplicate matching based on at least 3 critical matching fields
 * (Stamp Duty No, Customs Ref, Consignee Name, Declarant Name)
 */
export function isDuplicateDeclaration(a: Partial<CusDecRecord>, b: Partial<CusDecRecord>): boolean {
  if (a.id && b.id && a.id === b.id) return false;

  const aStamp = a.greenStampNumber && a.greenStampNumber !== '000000' && a.greenStampNumber.length >= 4
    ? a.greenStampNumber.trim()
    : null;
  const bStamp = b.greenStampNumber && b.greenStampNumber !== '000000' && b.greenStampNumber.length >= 4
    ? b.greenStampNumber.trim()
    : null;

  const aRef = a.customsRefNumber && a.customsRefNumber !== 'UNKNOWN' && a.customsRefNumber.length >= 4
    ? a.customsRefNumber.replace(/\s+/g, '').toUpperCase()
    : null;
  const bRef = b.customsRefNumber && b.customsRefNumber !== 'UNKNOWN' && b.customsRefNumber.length >= 4
    ? b.customsRefNumber.replace(/\s+/g, '').toUpperCase()
    : null;

  const aConsignee = a.consigneeName && a.consigneeName !== 'UNKNOWN' && a.consigneeName.length >= 3
    ? a.consigneeName.trim().toUpperCase()
    : null;
  const bConsignee = b.consigneeName && b.consigneeName !== 'UNKNOWN' && b.consigneeName.length >= 3
    ? b.consigneeName.trim().toUpperCase()
    : null;

  const aDeclarant = a.declarantName && a.declarantName !== 'NOT SPECIFIED' && a.declarantName.length >= 3
    ? a.declarantName.trim().toUpperCase()
    : null;
  const bDeclarant = b.declarantName && b.declarantName !== 'NOT SPECIFIED' && b.declarantName.length >= 3
    ? b.declarantName.trim().toUpperCase()
    : null;

  const aDate = a.customsDate && a.customsDate.trim().length >= 6 ? a.customsDate.trim() : null;
  const bDate = b.customsDate && b.customsDate.trim().length >= 6 ? b.customsDate.trim() : null;

  let matchPoints = 0;
  if (aStamp && bStamp && aStamp === bStamp) matchPoints++;
  if (aRef && bRef && aRef === bRef) matchPoints++;
  if (aConsignee && bConsignee && (aConsignee === bConsignee || aConsignee.includes(bConsignee) || bConsignee.includes(aConsignee))) matchPoints++;
  if (aDeclarant && bDeclarant && (aDeclarant === bDeclarant || aDeclarant.includes(bDeclarant) || bDeclarant.includes(aDeclarant))) matchPoints++;
  if (aDate && bDate && aDate === bDate) matchPoints++;

  // Must match Stamp + Customs Ref AND at least one other field (Consignee, Declarant, or Customs Date), reaching at least 3 matching critical fields
  if (aStamp && bStamp && aStamp === bStamp && aRef && bRef && aRef === bRef && matchPoints >= 3) {
    return true;
  }

  // Exact binary file hash match + at least stamp or ref match
  if (a.fileHash && b.fileHash && a.fileHash === b.fileHash && (aStamp === bStamp || aRef === bRef)) {
    return true;
  }

  return false;
}

/**
 * Dynamically re-synchronizes duplicate flags across the entire recordsCache.
 * Guarantees that a declaration is NEVER marked duplicate if it is the only one in the ledger.
 * The earliest declaration in a cluster remains clean/primary, and redundant copies are flagged.
 */
export function syncLedgerDuplicateFlags(): void {
  const n = recordsCache.length;
  if (n === 0) return;

  const seenGroup = new Set<number>();
  const dupIds = new Set<string>();

  for (let i = 0; i < n; i++) {
    if (seenGroup.has(i)) continue;
    const primary = recordsCache[i];
    let hasDup = false;

    for (let j = i + 1; j < n; j++) {
      if (seenGroup.has(j)) continue;
      if (isDuplicateDeclaration(primary, recordsCache[j])) {
        recordsCache[j].isDuplicate = true;
        dupIds.add(recordsCache[j].id);
        seenGroup.add(j);
        hasDup = true;
      }
    }

    recordsCache[i].isDuplicate = false;
    if (hasDup) {
      seenGroup.add(i);
    }
  }

  // Clear isDuplicate flag and issues for any record that does not belong to an active duplicate cluster
  for (const r of recordsCache) {
    if (!dupIds.has(r.id)) {
      r.isDuplicate = false;
      if (r.issues && r.issues.length > 0) {
        r.issues = r.issues.filter(iss => !iss.toLowerCase().includes('duplicate'));
      }
    }
  }
}

function findDuplicateIndex(record: Partial<CusDecRecord>): number {
  if (record.id) {
    const byId = recordsCache.findIndex(r => r.id === record.id);
    if (byId >= 0) return byId;
  }

  return recordsCache.findIndex(existing => isDuplicateDeclaration(record, existing));
}

export async function saveRecord(
  record: CusDecRecord,
  options?: { deferDuplicateSync?: boolean }
): Promise<CusDecRecord> {
  // Update in-place if an identical record ID or identical fileHash already exists in cache
  const existingById = record.id ? recordsCache.findIndex(r => r.id === record.id) : -1;
  const existingByHash = existingById < 0 && record.fileHash
    ? recordsCache.findIndex(r => r.fileHash === record.fileHash)
    : -1;
  const existingIdx = existingById >= 0 ? existingById : existingByHash;
  let saved: CusDecRecord;

  if (existingIdx >= 0) {
    const existing = recordsCache[existingIdx];
    saved = {
      ...existing,
      ...record,
      id: existing.id,
      updatedAt: new Date().toISOString()
    };
    recordsCache[existingIdx] = saved;
  } else {
    // New uploaded document! Check if it is a duplicate of an existing declaration
    const isDup = findDuplicateIndex(record) >= 0;
    const issues = Array.isArray(record.issues) ? [...record.issues] : [];
    if (isDup && !issues.some(i => i.toLowerCase().includes('duplicate'))) {
      issues.push('Duplicate declaration entry');
    }

    saved = {
      ...record,
      id: record.id || ('REC_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6)),
      isDuplicate: isDup,
      issues,
      createdAt: record.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      mergeCount: 1
    };
    // Prepend new record so EVERY uploaded file gets its own row in the ledger!
    recordsCache.unshift(saved);
  }

  if (!options?.deferDuplicateSync) {
    syncLedgerDuplicateFlags();
  }
  lastFreshSyncAt = Date.now();
  scheduleRecordsSave();

  // Fire-and-forget Supabase Sync so worker slots are freed immediately (if not in local-only storage mode)
  if (isSupabaseConfigured() && !isLocalStorageOnly()) {
    const supabase = getSupabase();
    if (supabase) {
      void safeSupabaseExec(() => supabase.from('cusdec_records').upsert(recordToRow(saved)), 'saveRecord');
    }
  }

  return attachTallyFlagToRecord(saved);
}

export async function updateRecord(id: string, updates: Partial<CusDecRecord>): Promise<CusDecRecord | null> {
  const idx = recordsCache.findIndex(r => r.id === id);
  if (idx >= 0) {
    const current = recordsCache[idx];
    const {
      tallyFlag: _ignoredFlag,
      tallyUnflagged: _ignoredUnflagged,
      tallyUnflaggedBy: _ignoredUnflaggedBy,
      tallyUnflaggedAt: _ignoredUnflaggedAt,
      ...cleanUpdates
    } = updates;
    recordsCache[idx] = {
      ...current,
      ...cleanUpdates,
      status: cleanUpdates.status || (cleanUpdates.manualCorrection ? 'CORRECTED' : current.status),
      manualCorrection: cleanUpdates.manualCorrection !== undefined ? cleanUpdates.manualCorrection : true,
      updatedAt: new Date().toISOString()
    };
    scheduleRecordsSave();

    if (isSupabaseConfigured() && !isLocalStorageOnly()) {
      const supabase = getSupabase();
      if (supabase) {
        await safeSupabaseExec(() => supabase.from('cusdec_records').update(recordToRow(recordsCache[idx])).eq('id', id), 'updateRecord');
      }
    }

    return attachTallyFlagToRecord(recordsCache[idx]);
  }
  return null;
}

/**
 * Persist explicit Tally unflag / re-flag state on a record (IC role only, checked by route).
 * Does not alter verification status or manualCorrection.
 */
export async function setRecordTallyUnflagged(
  id: string,
  unflagged: boolean,
  actorName?: string
): Promise<CusDecRecord | null> {
  const idx = recordsCache.findIndex(r => r.id === id);
  if (idx < 0) return null;

  const current = recordsCache[idx];
  const now = new Date().toISOString();
  recordsCache[idx] = {
    ...current,
    tallyUnflagged: unflagged,
    tallyUnflaggedBy: unflagged ? (actorName || 'IC Officer') : undefined,
    tallyUnflaggedAt: unflagged ? now : undefined,
    updatedAt: now,
  };
  flushRecordsSync();

  return attachTallyFlagToRecord(recordsCache[idx]);
}

export async function setBulkTallyUnflagged(
  ids: string[],
  unflagged: boolean,
  actorName?: string
): Promise<number> {
  const idSet = new Set(ids);
  const now = new Date().toISOString();
  let updatedCount = 0;

  recordsCache = recordsCache.map((r) => {
    if (!idSet.has(r.id)) return r;
    updatedCount++;
    return {
      ...r,
      tallyUnflagged: unflagged,
      tallyUnflaggedBy: unflagged ? (actorName || 'IC Officer') : undefined,
      tallyUnflaggedAt: unflagged ? now : undefined,
      updatedAt: now,
    };
  });

  if (updatedCount > 0) {
    flushRecordsSync();
  }
  return updatedCount;
}

export async function deleteRecord(id: string): Promise<boolean> {
  const initialLen = recordsCache.length;
  recordsCache = recordsCache.filter(r => r.id !== id);
  if (recordsCache.length !== initialLen) {
    syncLedgerDuplicateFlags();
    flushRecordsSync();

    if (isSupabaseConfigured() && !isLocalStorageOnly()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          await supabase.from('cusdec_records').delete().eq('id', id);
        } catch (err: any) {
          console.error('[Supabase Delete Error]:', err.message);
        }
      }
    }
    return true;
  }
  return false;
}

export async function deleteRecords(ids: string[]): Promise<number> {
  if (!Array.isArray(ids) || ids.length === 0) return 0;
  const initialLen = recordsCache.length;
  const idSet = new Set(ids);
  recordsCache = recordsCache.filter(r => !idSet.has(r.id));
  const deletedCount = initialLen - recordsCache.length;
  if (deletedCount > 0) {
    syncLedgerDuplicateFlags();
    flushRecordsSync();

    if (isSupabaseConfigured() && !isLocalStorageOnly()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          for (let i = 0; i < ids.length; i += 50) {
            const chunk = ids.slice(i, i + 50);
            await supabase.from('cusdec_records').delete().in('id', chunk);
          }
        } catch (err: any) {
          console.error('[Supabase Bulk Delete Error]:', err.message);
        }
      }
    }
  }
  return deletedCount;
}

export async function getStatisticsRecords(activeRecords?: CusDecRecord[]): Promise<CusDecRecord[]> {
  const active = activeRecords ?? (await getFreshRecords());
  if (statsHistoryCache.length === 0) {
    statsHistoryCache = readJsonFile<CusDecRecord[]>(STATS_HISTORY_FILE, []);
  }
  if (statsHistoryCache.length === 0) return active;

  const byId = new Map<string, CusDecRecord>();
  for (const r of statsHistoryCache) {
    byId.set(r.id, r);
  }
  for (const r of active) {
    byId.set(r.id, r);
  }
  return attachTallyFlags(Array.from(byId.values()));
}

export async function clearAllRecords(): Promise<boolean> {
  if (recordsCache.length > 0) {
    const existingIds = new Set(statsHistoryCache.map(r => r.id));
    const toArchive = stripTransientFields(recordsCache).filter(r => !existingIds.has(r.id));
    if (toArchive.length > 0) {
      statsHistoryCache = [...toArchive, ...statsHistoryCache];
      writeJsonFile(STATS_HISTORY_FILE, statsHistoryCache);
    }
  }

  recordsCache = [];
  flushRecordsSync();

  if (isSupabaseConfigured() && !isLocalStorageOnly()) {
    const supabase = getSupabase();
    if (supabase) {
      try {
        await supabase.from('cusdec_records').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      } catch (err: any) {
        console.error('[Supabase Clear All Error]:', err.message);
      }
    }
  }

  return true;
}

export async function restoreBackupData(payload: {
  records?: CusDecRecord[];
  statisticsRecords?: CusDecRecord[];
}): Promise<{ restoredRecords: number; restoredStatisticsRecords: number }> {
  let restoredRecords = 0;
  let restoredStatisticsRecords = 0;

  if (Array.isArray(payload.records) && payload.records.length > 0) {
    const byId = new Map<string, CusDecRecord>();
    for (const r of recordsCache) {
      if (r?.id) byId.set(r.id, r);
    }
    for (const r of payload.records) {
      if (r?.id && !byId.has(r.id)) {
        byId.set(r.id, r);
        restoredRecords++;
      }
    }
    recordsCache = Array.from(byId.values());
    lastFreshSyncAt = Date.now();
    flushRecordsSync();
  }

  if (Array.isArray(payload.statisticsRecords) && payload.statisticsRecords.length > 0) {
    if (statsHistoryCache.length === 0) {
      statsHistoryCache = readJsonFile<CusDecRecord[]>(STATS_HISTORY_FILE, []);
    }
    const statsById = new Map<string, CusDecRecord>();
    for (const r of statsHistoryCache) {
      if (r?.id) statsById.set(r.id, r);
    }
    for (const r of payload.statisticsRecords) {
      if (r?.id && !statsById.has(r.id)) {
        statsById.set(r.id, r);
        restoredStatisticsRecords++;
      }
    }
    statsHistoryCache = stripTransientFields(Array.from(statsById.values()));
    writeJsonFile(STATS_HISTORY_FILE, statsHistoryCache);
  }

  return { restoredRecords, restoredStatisticsRecords };
}

export async function deduplicateExistingRecords(): Promise<number> {
  const duplicateIdsToRemove: string[] = [];
  const n = recordsCache.length;
  const markedDups = new Set<number>();

  for (let i = 0; i < n; i++) {
    if (markedDups.has(i)) continue;
    const primary = recordsCache[i];
    for (let j = i + 1; j < n; j++) {
      if (markedDups.has(j)) continue;
      if (isDuplicateDeclaration(primary, recordsCache[j])) {
        duplicateIdsToRemove.push(recordsCache[j].id);
        markedDups.add(j);
      }
    }
  }

  if (duplicateIdsToRemove.length > 0) {
    const idSet = new Set(duplicateIdsToRemove);
    recordsCache = recordsCache.filter(r => !idSet.has(r.id));
    syncLedgerDuplicateFlags();
    flushRecordsSync();

    if (isSupabaseConfigured() && !isLocalStorageOnly()) {
      const supabase = getSupabase();
      if (supabase) {
        try {
          for (let i = 0; i < duplicateIdsToRemove.length; i += 50) {
            const chunk = duplicateIdsToRemove.slice(i, i + 50);
            await supabase.from('cusdec_records').delete().in('id', chunk);
          }
        } catch (err: any) {
          console.error('[Supabase Deduplicate Delete Error]:', err.message);
        }
      }
    }
  }
  return duplicateIdsToRemove.length;
}

export function getSettings(): Settings {
  return settingsCache;
}

export function updateSettings(updates: Partial<Settings>): Settings {
  settingsCache = {
    ...settingsCache,
    ...updates,
    geminiApiKey: process.env.GEMINI_API_KEY || settingsCache.geminiApiKey,
    geminiBackupApiKey: process.env.GEMINI_BACKUP_API_KEY || settingsCache.geminiBackupApiKey,
    geminiApiKey3: updates.geminiApiKey3 !== undefined ? updates.geminiApiKey3 : (settingsCache.geminiApiKey3 || process.env.GEMINI_API_KEY_3 || ''),
    customApiKey: updates.customApiKey !== undefined ? updates.customApiKey : (settingsCache.customApiKey || ''),
    useCustomApiKey: updates.useCustomApiKey !== undefined ? Boolean(updates.useCustomApiKey) : (settingsCache.useCustomApiKey || false)
  };
  writeJsonFile(SETTINGS_FILE, settingsCache);

  if (updates.geminiApiKey3 !== undefined) {
    process.env.GEMINI_API_KEY_3 = updates.geminiApiKey3;
    try {
      const envPath = path.join(process.cwd(), '.env.local');
      if (fs.existsSync(envPath)) {
        let envText = fs.readFileSync(envPath, 'utf8');
        if (envText.includes('GEMINI_API_KEY_3=')) {
          envText = envText.replace(/GEMINI_API_KEY_3=.*(\r?\n|$)/, `GEMINI_API_KEY_3=${updates.geminiApiKey3}$1`);
        } else {
          envText += `\nGEMINI_API_KEY_3=${updates.geminiApiKey3}\n`;
        }
        fs.writeFileSync(envPath, envText, 'utf8');
      }
    } catch (e: any) {
      console.warn('Could not persist GEMINI_API_KEY_3 to .env.local:', e.message);
    }
  }

  if (isSupabaseConfigured() && !isLocalStorageOnly()) {
    const supabase = getSupabase();
    if (supabase) {
      safeSupabaseExec(async () => {
        const payload: any = {
          id: 'default',
          gemini_api_key: settingsCache.geminiApiKey || null,
          gemini_backup_api_key: settingsCache.geminiBackupApiKey || null,
          gemini_model: settingsCache.geminiModel,
          auto_verify_threshold: settingsCache.autoVerifyThreshold,
          worker_concurrency: settingsCache.workerConcurrency,
          consignor_consignee_mode: settingsCache.consignorConsigneeMode,
          preserve_leading_zeros: settingsCache.preserveLeadingZeros,
          updated_at: new Date().toISOString()
        };
        // Try with gemini_api_key_3 if set, fallback if column missing in Supabase schema
        if (settingsCache.geminiApiKey3) {
          const res = await supabase.from('app_settings').upsert({ ...payload, gemini_api_key_3: settingsCache.geminiApiKey3 });
          if (!res.error) return res;
        }
        return await supabase.from('app_settings').upsert(payload);
      }, 'updateSettings');
    }
  }

  return settingsCache;
}

export function getStats(): Stats {
  const total = recordsCache.length;
  const verified = recordsCache.filter(r => r.status === 'VERIFIED').length;
  const needsReview = recordsCache.filter(r => r.status === 'NEEDS_REVIEW').length;
  const corrected = recordsCache.filter(r => r.status === 'CORRECTED').length;
  const accuracyRate = total > 0 ? (((verified + corrected) / total) * 100).toFixed(1) : '100.0';

  return {
    total,
    verified,
    needsReview,
    corrected,
    accuracyRate: parseFloat(accuracyRate)
  };
}
