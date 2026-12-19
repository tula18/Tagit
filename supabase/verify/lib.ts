/**
 * Shared runner for `pnpm verify:staging` (Phase 6A) and `pnpm verify:live` (Phase 6B).
 * Prints a per-service LIVE / SKIPPED / FAIL table. Never prints secret values.
 */
export type Status = 'LIVE' | 'SKIPPED' | 'FAIL';

export interface Row {
  service: string;
  status: Status;
  detail: string;
}

export class Report {
  readonly rows: Row[] = [];

  add(service: string, status: Status, detail: string): void {
    this.rows.push({ service, status, detail });
    const mark = status === 'LIVE' ? '✔' : status === 'SKIPPED' ? '·' : '✘';
    console.log(`  ${mark} ${service.padEnd(22)} ${status.padEnd(7)} ${detail}`);
  }

  /** Runs one check; a thrown error becomes a FAIL row with the message (secrets are never in messages). */
  async check(service: string, fn: () => Promise<string | { status: Status; detail: string }>): Promise<boolean> {
    try {
      const r = await fn();
      if (typeof r === 'string') this.add(service, 'LIVE', r);
      else this.add(service, r.status, r.detail);
      return typeof r === 'string' || r.status !== 'FAIL';
    } catch (e) {
      this.add(service, 'FAIL', e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  print(title: string): number {
    const w = Math.max(...this.rows.map((r) => r.service.length), 7);
    const line = '─'.repeat(w + 12 + 60);
    console.log(`\n${title}\n${line}`);
    console.log(`${'SERVICE'.padEnd(w)}  ${'STATUS'.padEnd(8)}  DETAIL`);
    console.log(line);
    for (const r of this.rows) console.log(`${r.service.padEnd(w)}  ${r.status.padEnd(8)}  ${r.detail.slice(0, 110)}`);
    console.log(line);
    const n = (s: Status) => this.rows.filter((r) => r.status === s).length;
    console.log(`LIVE ${n('LIVE')} · SKIPPED ${n('SKIPPED')} · FAIL ${n('FAIL')}`);
    return n('FAIL');
  }
}

export const env = (k: string): string => (Deno.env.get(k) ?? '').trim();
export const has = (...keys: string[]) => keys.every((k) => env(k) !== '');

export class HttpError extends Error {
  constructor(readonly status: number, readonly body: unknown, label: string) {
    const code = (body as { error?: { code?: string; message?: string } } | null)?.error;
    super(`${label}: HTTP ${status}${code?.code ? ` ${code.code}` : ''}${code?.message ? ` (${code.message})` : ''}`);
  }
}

export async function http<T>(label: string, url: string, init: RequestInit = {}, timeoutMs = 45_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) throw new HttpError(res.status, body, label);
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
