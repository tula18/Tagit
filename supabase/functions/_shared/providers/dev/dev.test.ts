import { assertEquals, assertRejects, assertThrows } from '@std/assert';

import { LocalStorageAdapter, splitKey } from './localStorage.ts';
import { MockAttestationAdapter, parseMockToken } from './mockAttestation.ts';

// ---------------- MockAttestationAdapter ----------------
Deno.test('mock attestation: Dev Menu tier → trust, bound to the exact challenge / request hash', async () => {
  const m = new MockAttestationAdapter();
  assertEquals(await m.verifyAttestation({ token: 'mock-attest:strong:n1', challenge: 'n1', keyId: 'dev-key-ios' }), {
    trust: 'attested',
    publicKeyPem: 'mock-public-key:dev-key-ios',
  });
  assertEquals((await m.verifyAttestation({ token: 'mock-attest:strong:n1', challenge: 'n1' })).publicKeyPem, undefined);
  assertEquals((await m.verifyAttestation({ token: 'mock-attest:degraded:n1', challenge: 'n1' })).trust, 'unverified');
  assertEquals((await m.verifyAttestation({ token: 'mock-attest:emulator:n1', challenge: 'n1' })).trust, 'failed');
  assertEquals((await m.verifyAttestation({ token: 'mock-attest:strong:n1', challenge: 'n2' })).reason, 'mock_token_mismatch');
  assertEquals((await m.verifyAttestation({ token: 'real-looking-token', challenge: 'n1' })).trust, 'failed');

  assertEquals(await m.verifyAssertion({ token: 'mock-assert:strong:h', requestHash: 'h', prevSignCount: 4 }), { trust: 'attested', signCount: 5 });
  assertEquals((await m.verifyAssertion({ token: 'mock-assert:strong:h', requestHash: 'h' })).signCount, 1);
  assertEquals((await m.verifyAssertion({ token: 'mock-assert:strong:h', requestHash: 'tampered' })).trust, 'failed');
  assertEquals((await m.verifyAssertion({ token: 'mock-attest:strong:h', requestHash: 'h' })).trust, 'failed');
  assertEquals(await m.queryDeviceFlags(), null);
  assertEquals(await m.updateDeviceFlags(), false);
  assertEquals(parseMockToken('attest', 'mock-attest:bogus:x'), null);
});

// ---------------- LocalStorageAdapter ----------------
interface Call {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}

function storageFake(route: (c: Call) => { status?: number; body?: unknown }) {
  const calls: Call[] = [];
  const fn = ((url: string, init: RequestInit = {}) => {
    const c: Call = {
      method: init.method ?? 'GET',
      url: String(url),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
      headers: init.headers as Record<string, string>,
    };
    calls.push(c);
    const r = route(c);
    return Promise.resolve(new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200 }));
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const cfg = (fetchFn: typeof fetch) => ({
  internalUrl: 'http://kong:8000/',
  publicUrl: 'http://127.0.0.1:54321',
  serviceRoleKey: 'service-key',
  fetch: fetchFn,
});

Deno.test('key → bucket mapping', () => {
  assertEquals(splitKey('temp-scans/u/s/front.webp'), { bucket: 'dev-temp-scans', path: 'u/s/front.webp' });
  assertEquals(splitKey('users/u/scans/s/x.webp'), { bucket: 'dev-users', path: 'u/scans/s/x.webp' });
  assertEquals(splitKey('public-listings/l/0.webp'), { bucket: 'dev-public-listings', path: 'l/0.webp' });
  assertThrows(() => splitKey('nope/x'));
  assertThrows(() => splitKey('noslash'));
});

Deno.test('local signed upload: service-role sign call (x-upsert), host URL returned, exact type/length headers', async () => {
  const f = storageFake(() => ({ body: { url: '/object/upload/sign/dev-temp-scans/u1/s1/front.webp?token=abc', token: 'abc' } }));
  const s = new LocalStorageAdapter(cfg(f.fn));
  const up = await s.createSignedUpload('temp-scans/u1/s1/front.webp', 'image/webp', 4096);
  assertEquals(up, {
    url: 'http://127.0.0.1:54321/storage/v1/object/upload/sign/dev-temp-scans/u1/s1/front.webp?token=abc',
    method: 'PUT',
    headers: { 'content-type': 'image/webp', 'content-length': '4096' },
    expiresInSeconds: 120,
  });
  assertEquals(f.calls[0]!.url, 'http://kong:8000/storage/v1/object/upload/sign/dev-temp-scans/u1/s1/front.webp');
  assertEquals(f.calls[0]!.headers.authorization, 'Bearer service-key');
  assertEquals(f.calls[0]!.headers['x-upsert'], 'true');
  await assertRejects(() => s.createSignedUpload('temp-scans/../x.webp', 'image/webp', 1));
});

Deno.test('local signed GET, copy across buckets, public URL', async () => {
  const f = storageFake((c) => (c.url.includes('/object/sign/') ? { body: { signedURL: '/object/sign/dev-users/u1/a.webp?token=t' } } : { body: { Key: 'x' } }));
  const s = new LocalStorageAdapter(cfg(f.fn));
  assertEquals(await s.signedGetUrl('users/u1/a.webp', 60), 'http://127.0.0.1:54321/storage/v1/object/sign/dev-users/u1/a.webp?token=t');
  assertEquals(f.calls[0]!.body, { expiresIn: 60 });
  await s.copy('temp-scans/u1/s1/front.webp', 'users/u1/scans/s1/front.webp');
  assertEquals(f.calls[1]!.url, 'http://kong:8000/storage/v1/object/copy');
  assertEquals(f.calls[1]!.headers['x-upsert'], 'true', 'a new photo replaces the one already there');
  assertEquals(f.calls[1]!.body, {
    bucketId: 'dev-temp-scans',
    sourceKey: 'u1/s1/front.webp',
    destinationBucket: 'dev-users',
    destinationKey: 'u1/scans/s1/front.webp',
  });
  assertEquals(s.publicUrl('public-listings/l1/0.webp'), 'http://127.0.0.1:54321/storage/v1/object/public/dev-public-listings/l1/0.webp');
});

/** In-memory tree of the Storage list API (one level per call; folders have id null). */
function tree(objects: Record<string, string>) {
  return (c: Call) => {
    if (c.method === 'DELETE') return { body: [] };
    const { prefix, offset } = c.body as { prefix: string; offset: number };
    if (offset > 0) return { body: [] };
    const base = prefix ? `${prefix}/` : '';
    const children = new Map<string, { name: string; id: string | null; created_at: string | null }>();
    for (const [path, created] of Object.entries(objects)) {
      if (!path.startsWith(base)) continue;
      const [head, ...rest] = path.slice(base.length).split('/');
      children.set(head!, rest.length ? { name: head!, id: null, created_at: null } : { name: head!, id: path, created_at: created });
    }
    return { body: [...children.values()] };
  };
}

Deno.test('deletePrefix walks folders recursively and deletes in one batch', async () => {
  const f = storageFake(
    tree({
      'u1/scans/s1/front.webp': '2026-12-18T10:00:00Z',
      'u1/scans/s1/label.webp': '2026-12-18T10:00:00Z',
      'u1/scans/s2/front.webp': '2026-12-18T10:00:00Z',
      'u2/scans/s9/front.webp': '2026-12-18T10:00:00Z',
    }),
  );
  const s = new LocalStorageAdapter(cfg(f.fn));
  assertEquals(await s.deletePrefix('users/u1/'), 3);
  const del = f.calls.find((c) => c.method === 'DELETE')!;
  assertEquals(del.url, 'http://kong:8000/storage/v1/object/dev-users');
  assertEquals((del.body as { prefixes: string[] }).prefixes.sort(), ['u1/scans/s1/front.webp', 'u1/scans/s1/label.webp', 'u1/scans/s2/front.webp']);
});

Deno.test('24h temp cleanup only removes objects older than the cutoff', async () => {
  const f = storageFake(tree({ 'u1/old/front.webp': '2026-12-16T10:00:00Z', 'u1/new/front.webp': '2026-12-18T11:00:00Z', 'u2/x/label.webp': '' }));
  const s = new LocalStorageAdapter(cfg(f.fn));
  assertEquals(await s.deleteTempOlderThan(Date.parse('2026-12-17T12:00:00Z')), 2);
  const del = f.calls.find((c) => c.method === 'DELETE')!;
  assertEquals((del.body as { prefixes: string[] }).prefixes.sort(), ['u1/old/front.webp', 'u2/x/label.webp']);
});

Deno.test('Storage API errors surface with status', async () => {
  const s = new LocalStorageAdapter(cfg(storageFake(() => ({ status: 400, body: { message: 'mime type not supported' } })).fn));
  await assertRejects(() => s.createSignedUpload('temp-scans/u/s/front.webp', 'image/webp', 1), Error, '(400)');
});

Deno.test('list pagination: requests the next page when a page is full', async () => {
  const page = Array.from({ length: 1000 }, (_, i) => ({ name: `f${i}.webp`, id: `id${i}`, created_at: '2026-12-18T10:00:00Z' }));
  const f = storageFake((c) => {
    if (c.method === 'DELETE') return { body: [] };
    return { body: (c.body as { offset: number }).offset === 0 ? page : [{ name: 'last.webp', id: 'z', created_at: null }] };
  });
  assertEquals(await new LocalStorageAdapter(cfg(f.fn)).deletePrefix('temp-scans/u1'), 1001);
  assertEquals(f.calls.filter((c) => c.method === 'DELETE').length, 2);
});
