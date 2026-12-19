import { DatabaseSync } from 'node:sqlite';

import { HISTORY_LIMIT, type HistoryDb, type ScanHistoryEntry, clearHistory, deleteScan, getScan, listScans, migrate, upsertScan } from './sqlite';

/** node:sqlite stand-in for the expo-sqlite async API (same SQLite dialect). */
function fakeDb(): HistoryDb {
  const db = new DatabaseSync(':memory:');
  type P = (string | number | null)[];
  return {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: (async (sql: string, params: P) => {
      const r = db.prepare(sql).run(...params);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    }) as HistoryDb['runAsync'],
    getAllAsync: (async (sql: string, params: P) => db.prepare(sql).all(...params)) as HistoryDb['getAllAsync'],
    getFirstAsync: (async (sql: string, params: P = []) => db.prepare(sql).get(...params) ?? null) as HistoryDb['getFirstAsync'],
  };
}

const entry = (i: number, over: Partial<ScanHistoryEntry> = {}): ScanHistoryEntry => ({
  id: `scan-${i}`,
  createdAt: 1_000 + i,
  updatedAt: 1_000 + i,
  status: 'complete',
  title: `Item ${i}`,
  category: 'phones',
  thumbnailUri: null,
  currency: 'ILS',
  quickSale: 100,
  fairPrice: 150,
  topDollar: 200,
  inVault: false,
  payload: { i },
  ...over,
});

describe('local scan history (expo-sqlite)', () => {
  it('migrates idempotently to the current schema version', async () => {
    const db = fakeDb();
    expect(await migrate(db)).toBe(1);
    expect(await migrate(db)).toBe(1);
  });

  it('upserts, keeps created_at, round-trips JSON + booleans', async () => {
    const db = fakeDb();
    await migrate(db);
    await upsertScan(db, entry(1, { status: 'identifying', payload: null }));
    await upsertScan(db, entry(1, { createdAt: 9_999, updatedAt: 2_000, status: 'complete', inVault: true }));
    const got = await getScan(db, 'scan-1');
    expect(got).toMatchObject({ createdAt: 1_001, updatedAt: 2_000, status: 'complete', inVault: true, payload: { i: 1 } });
    expect(await getScan(db, 'missing')).toBeNull();
  });

  it('lists newest first, filters the vault, trims non-vault history beyond the limit', async () => {
    const db = fakeDb();
    await migrate(db);
    await upsertScan(db, entry(0, { inVault: true, payload: undefined }));
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) await upsertScan(db, entry(i));
    const all = await listScans(db);
    expect(all).toHaveLength(HISTORY_LIMIT);
    expect(all[0]!.id).toBe(`scan-${HISTORY_LIMIT + 5}`);
    expect(await getScan(db, 'scan-0')).not.toBeNull(); // vault survives trimming
    expect((await listScans(db, { vaultOnly: true })).map((e) => e.id)).toEqual(['scan-0']);
    expect(await listScans(db, { limit: 2 })).toHaveLength(2);
  });

  it('deletes one scan and clears everything', async () => {
    const db = fakeDb();
    await migrate(db);
    await upsertScan(db, entry(1));
    await upsertScan(db, entry(2));
    await deleteScan(db, 'scan-1');
    expect((await listScans(db)).map((e) => e.id)).toEqual(['scan-2']);
    await clearHistory(db);
    expect(await listScans(db)).toEqual([]);
  });
});
