// Shared helpers for root scripts (doctor, env bootstrap). Plain Node ESM, no deps.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const IS_WIN = process.platform === 'win32';

/** Parse a dotenv file into an ordered Map (ignores comments, strips trailing inline comments). */
export function parseEnvFile(path) {
  const map = new Map();
  if (!existsSync(path)) return map;
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2];
    if (/^["']/.test(value)) {
      const q = value[0];
      const end = value.indexOf(q, 1);
      value = end > 0 ? value.slice(1, end) : value.slice(1);
    } else {
      value = value.replace(/(^|\s+)#.*$/, '').trim();
    }
    map.set(m[1], value);
  }
  return map;
}

/** Run a command synchronously; never throws. */
export function run(cmd, args = [], opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: IS_WIN, // resolve .cmd/.ps1 shims on Windows
    timeout: opts.timeout ?? 60_000,
    env: { ...process.env, ...(opts.env ?? {}) },
  });
  return {
    ok: res.status === 0,
    status: res.status,
    stdout: (res.stdout ?? '').trim(),
    stderr: (res.stderr ?? '').trim(),
    error: res.error,
  };
}

/** Path of the project-pinned Supabase CLI (devDependency), falling back to a global one. */
export function supabaseCmd() {
  const local = join(ROOT, 'node_modules', '.bin', IS_WIN ? 'supabase.cmd' : 'supabase');
  return existsSync(local) ? `"${local}"` : 'supabase';
}

/**
 * Resolve a tool that may be installed but not yet on this shell's PATH
 * (e.g. winget/installer updated PATH only for new terminals).
 * Returns { cmd, onPath } or null.
 */
export function resolveTool(name, fallbacks = []) {
  if (run(name, ['--version']).ok) return { cmd: name, onPath: true };
  for (const p of fallbacks) if (p && existsSync(p)) return { cmd: `"${p}"`, onPath: false };
  return null;
}

/** Parse `supabase status -o env` output (KEY="value" lines). */
export function supabaseStatusEnv() {
  const res = run(supabaseCmd(), ['status', '-o', 'env'], { timeout: 60_000 });
  if (!res.ok) return { ok: false, vars: new Map(), res };
  const vars = new Map();
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)="?(.*?)"?$/);
    if (m) vars.set(m[1], m[2]);
  }
  return { ok: vars.size > 0, vars, res };
}
