/**
 * Local scan history cache (expo-sqlite). Lets My Stuff / recent scans render instantly and offline;
 * the server (`scans` table) stays the source of truth. Versioned with PRAGMA user_version.
 */
import type { SQLiteDatabase } from 'expo-sqlite';

/** The subset of the expo-sqlite async API used here (lets tests run against node:sqlite). */
export type HistoryDb = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getAllAsync' | 'getFirstAsync'>;

export const DB_NAME = 'tagit.db';
export const SCHEMA_VERSION = 1;
export const HISTORY_LIMIT = 200;

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE IF NOT EXISTS scan_history (
      id            TEXT PRIMARY KEY NOT NULL,
      created_at    INTEGER NOT NULL,
      updated_at    INTEGER NOT NULL,
      status        TEXT NOT NULL,
      title         TEXT,
      category      TEXT,
      thumbnail_uri TEXT,
      currency      TEXT NOT NULL CHECK (currency IN ('ILS','USD')),
      quick_sale    REAL,
      fair_price    REAL,
      top_dollar    REAL,
      in_vault      INTEGER NOT NULL DEFAULT 0,
      payload_json  TEXT
    );
    CREATE INDEX IF NOT EXISTS scan_history_created_idx ON scan_history (created_at DESC);
  `,
};

export async function migrate(db: HistoryDb): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  while (version < SCHEMA_VERSION) {
    const next = version + 1;
    await db.execAsync(`BEGIN; ${MIGRATIONS[next]} PRAGMA user_version = ${next}; COMMIT;`);
    version = next;
  }
  return version;
}

export interface ScanHistoryEntry {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: 'identifying' | 'awaiting_answers' | 'valuating' | 'complete' | 'failed' | 'rejected';
  title: string | null;
  category: string | null;
  thumbnailUri: string | null;
  currency: 'ILS' | 'USD';
  quickSale: number | null;
  fairPrice: number | null;
  topDollar: number | null;
  inVault: boolean;
  payload: unknown;
}

interface Row {
  id: string;
  created_at: number;
  updated_at: number;
  status: ScanHistoryEntry['status'];
  title: string | null;
  category: string | null;
  thumbnail_uri: string | null;
  currency: 'ILS' | 'USD';
  quick_sale: number | null;
  fair_price: number | null;
  top_dollar: number | null;
  in_vault: number;
  payload_json: string | null;
}

const fromRow = (r: Row): ScanHistoryEntry => ({
  id: r.id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  status: r.status,
  title: r.title,
  category: r.category,
  thumbnailUri: r.thumbnail_uri,
  currency: r.currency,
  quickSale: r.quick_sale,
  fairPrice: r.fair_price,
  topDollar: r.top_dollar,
  inVault: r.in_vault === 1,
  payload: r.payload_json === null ? null : JSON.parse(r.payload_json),
});

/** Insert or update; keeps the original created_at and trims history beyond HISTORY_LIMIT (vault rows are kept). */
export async function upsertScan(db: HistoryDb, e: ScanHistoryEntry): Promise<void> {
  await db.runAsync(
    `INSERT INTO scan_history (id, created_at, updated_at, status, title, category, thumbnail_uri, currency,
                               quick_sale, fair_price, top_dollar, in_vault, payload_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       updated_at = excluded.updated_at, status = excluded.status, title = excluded.title,
       category = excluded.category, thumbnail_uri = excluded.thumbnail_uri, currency = excluded.currency,
       quick_sale = excluded.quick_sale, fair_price = excluded.fair_price, top_dollar = excluded.top_dollar,
       in_vault = excluded.in_vault, payload_json = excluded.payload_json`,
    [
      e.id,
      e.createdAt,
      e.updatedAt,
      e.status,
      e.title,
      e.category,
      e.thumbnailUri,
      e.currency,
      e.quickSale,
      e.fairPrice,
      e.topDollar,
      e.inVault ? 1 : 0,
      e.payload === null || e.payload === undefined ? null : JSON.stringify(e.payload),
    ],
  );
  await db.runAsync(
    `DELETE FROM scan_history WHERE in_vault = 0 AND id NOT IN
       (SELECT id FROM scan_history ORDER BY created_at DESC LIMIT ?)`,
    [HISTORY_LIMIT],
  );
}

export async function getScan(db: HistoryDb, id: string): Promise<ScanHistoryEntry | null> {
  const row = await db.getFirstAsync<Row>('SELECT * FROM scan_history WHERE id = ?', [id]);
  return row ? fromRow(row) : null;
}

export async function listScans(db: HistoryDb, opts: { vaultOnly?: boolean; limit?: number } = {}): Promise<ScanHistoryEntry[]> {
  const rows = await db.getAllAsync<Row>(
    `SELECT * FROM scan_history ${opts.vaultOnly ? 'WHERE in_vault = 1' : ''} ORDER BY created_at DESC LIMIT ?`,
    [opts.limit ?? HISTORY_LIMIT],
  );
  return rows.map(fromRow);
}

export async function deleteScan(db: HistoryDb, id: string): Promise<void> {
  await db.runAsync('DELETE FROM scan_history WHERE id = ?', [id]);
}

/** Account delete / sign-out: wipe local history. */
export async function clearHistory(db: HistoryDb): Promise<void> {
  await db.runAsync('DELETE FROM scan_history', []);
}

let opened: Promise<HistoryDb> | null = null;

/** Opens (once) and migrates the on-device database. */
export function openHistoryDb(): Promise<HistoryDb> {
  opened ??= (async () => {
    const { openDatabaseAsync } = await import('expo-sqlite');
    const db = await openDatabaseAsync(DB_NAME);
    await db.execAsync('PRAGMA journal_mode = WAL;');
    await migrate(db);
    return db;
  })();
  return opened;
}
