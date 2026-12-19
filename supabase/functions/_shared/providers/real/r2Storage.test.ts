import { assert, assertEquals, assertRejects } from '@std/assert';

import { R2StorageAdapter, parseListObjectsV2 } from './r2Storage.ts';

const DATETIME = '20261218T120000Z';
const CFG = {
  accountId: 'acc123',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  bucket: 'tagit-media',
  publicBaseUrl: 'https://media.tagit.app/',
  datetime: DATETIME,
};

// ---------- independent SigV4 (query) verifier — does not reuse aws4fetch ----------
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
async function hmac(key: ArrayBuffer | Uint8Array, msg: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(msg));
}
const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

async function expectedSignature(url: URL, method: string, headers: Record<string, string>): Promise<string> {
  const q = [...url.searchParams.entries()]
    .filter(([k]) => k !== 'X-Amz-Signature')
    .map(([k, v]) => [rfc3986(k), rfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const all: Record<string, string> = { host: url.host, ...headers };
  const signed = url.searchParams.get('X-Amz-SignedHeaders')!.split(';');
  const canonicalHeaders = signed.map((h) => `${h}:${all[h]!.trim()}\n`).join('');
  const canonical = [method, url.pathname, q, canonicalHeaders, signed.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const date = DATETIME.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const sts = ['AWS4-HMAC-SHA256', DATETIME, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(canonical)))].join('\n');
  let key = await hmac(enc.encode(`AWS4${CFG.secretAccessKey}`), date);
  for (const part of ['auto', 's3', 'aws4_request']) key = await hmac(key, part);
  return hex(await hmac(key, sts));
}

Deno.test('R2 presigned PUT locks content-type + content-length, expires in 120s, signature verifies independently', async () => {
  const r2 = new R2StorageAdapter(CFG);
  const up = await r2.createSignedUpload('temp-scans/u1/s1/front.webp', 'image/webp', 51234);
  const url = new URL(up.url);
  assertEquals(url.host, 'acc123.r2.cloudflarestorage.com');
  assertEquals(url.pathname, '/tagit-media/temp-scans/u1/s1/front.webp');
  assertEquals(url.searchParams.get('X-Amz-Expires'), '120');
  assertEquals(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assertEquals(url.searchParams.get('X-Amz-Credential'), `AKIDEXAMPLE/20261218/auto/s3/aws4_request`);
  assertEquals(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host');
  assertEquals(up.headers, { 'content-type': 'image/webp', 'content-length': '51234' });
  assertEquals(up.method, 'PUT');
  assertEquals(up.expiresInSeconds, 120);
  assertEquals(url.searchParams.get('X-Amz-Signature'), await expectedSignature(url, 'PUT', up.headers));

  // A different length produces a different signature → R2 would answer SignatureDoesNotMatch.
  const other = new URL((await r2.createSignedUpload('temp-scans/u1/s1/front.webp', 'image/webp', 51235)).url);
  assert(other.searchParams.get('X-Amz-Signature') !== url.searchParams.get('X-Amz-Signature'));
});

Deno.test('R2 signed GET + public URL', async () => {
  const r2 = new R2StorageAdapter(CFG);
  const get = new URL(await r2.signedGetUrl('users/u1/scans/s1/front.webp', 300));
  assertEquals(get.searchParams.get('X-Amz-Expires'), '300');
  assertEquals(get.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assertEquals(get.searchParams.get('X-Amz-Signature'), await expectedSignature(get, 'GET', {}));
  assertEquals(r2.publicUrl('public-listings/l1/0.webp'), 'https://media.tagit.app/public-listings/l1/0.webp');
});

Deno.test('R2 rejects unsafe keys before signing', async () => {
  const r2 = new R2StorageAdapter(CFG);
  await assertRejects(() => r2.createSignedUpload('temp-scans/../users/x.webp', 'image/webp', 1));
  await assertRejects(() => r2.createSignedUpload('other/x.webp', 'image/webp', 1));
  await assertRejects(() => r2.copy('users//x', 'users/y'));
});

// ---------- recorded S3 XML fixtures ----------
const PAGE_1 = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>tagit-media</Name><Prefix>users/u1/</Prefix>
<KeyCount>2</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>true</IsTruncated>
<Contents><Key>users/u1/scans/s1/front.webp</Key><Size>51234</Size></Contents>
<Contents><Key>users/u1/scans/s1/a&amp;b.webp</Key><Size>10</Size></Contents>
<NextContinuationToken>tok&amp;2</NextContinuationToken></ListBucketResult>`;
const PAGE_2 = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><KeyCount>1</KeyCount><IsTruncated>false</IsTruncated>
<Contents><Key>users/u1/scans/s2/label.webp</Key></Contents></ListBucketResult>`;

Deno.test('ListObjectsV2 parser: keys unescaped, continuation only when truncated', () => {
  assertEquals(parseListObjectsV2(PAGE_1), {
    keys: ['users/u1/scans/s1/front.webp', 'users/u1/scans/s1/a&b.webp'],
    nextToken: 'tok&2',
  });
  assertEquals(parseListObjectsV2(PAGE_2), { keys: ['users/u1/scans/s2/label.webp'], nextToken: null });
  assertEquals(parseListObjectsV2('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>').keys, []);
});

function recorder(handler: (req: Request) => Response) {
  const calls: { method: string; url: URL; headers: Headers }[] = [];
  const fetchFn = ((input: Request) => {
    calls.push({ method: input.method, url: new URL(input.url), headers: input.headers });
    return Promise.resolve(handler(input));
  }) as typeof fetch;
  return { calls, fetchFn };
}

Deno.test('R2 deletePrefix pages through ListObjectsV2 and deletes every key (signed requests)', async () => {
  const { calls, fetchFn } = recorder((req) => {
    const u = new URL(req.url);
    if (req.method === 'GET') return new Response(u.searchParams.get('continuation-token') === 'tok&2' ? PAGE_2 : PAGE_1);
    return new Response(null, { status: u.pathname.endsWith('a%26b.webp') ? 404 : 204 });
  });
  const r2 = new R2StorageAdapter({ ...CFG, fetch: fetchFn });
  assertEquals(await r2.deletePrefix('users/u1/'), 3);
  const lists = calls.filter((c) => c.method === 'GET');
  assertEquals(lists.length, 2);
  assertEquals(lists[0]!.url.searchParams.get('prefix'), 'users/u1/');
  assertEquals(lists[0]!.url.searchParams.get('list-type'), '2');
  assertEquals(lists[1]!.url.searchParams.get('continuation-token'), 'tok&2');
  assertEquals(
    calls.filter((c) => c.method === 'DELETE').map((c) => c.url.pathname),
    ['/tagit-media/users/u1/scans/s1/front.webp', '/tagit-media/users/u1/scans/s1/a%26b.webp', '/tagit-media/users/u1/scans/s2/label.webp'],
  );
  for (const c of calls) assert(c.headers.get('authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/'));
});

Deno.test('R2 deletePrefix surfaces list/delete failures', async () => {
  await assertRejects(
    () => new R2StorageAdapter({ ...CFG, fetch: recorder(() => new Response('x', { status: 403 })).fetchFn }).deletePrefix('users/u1/'),
    Error,
    'R2 list failed (403)',
  );
  const del500 = recorder((req) => (req.method === 'GET' ? new Response(PAGE_2) : new Response('boom', { status: 500 })));
  await assertRejects(() => new R2StorageAdapter({ ...CFG, fetch: del500.fetchFn }).deletePrefix('users/u1/'), Error, 'R2 delete failed (500)');
});

Deno.test('R2 copy uses x-amz-copy-source and treats a 200 <Error> body as failure', async () => {
  const ok = recorder(() => new Response('<CopyObjectResult><ETag>"x"</ETag></CopyObjectResult>'));
  await new R2StorageAdapter({ ...CFG, fetch: ok.fetchFn }).copy('temp-scans/u1/s1/front.webp', 'users/u1/scans/s1/front.webp');
  assertEquals(ok.calls[0]!.method, 'PUT');
  assertEquals(ok.calls[0]!.url.pathname, '/tagit-media/users/u1/scans/s1/front.webp');
  assertEquals(ok.calls[0]!.headers.get('x-amz-copy-source'), '/tagit-media/temp-scans/u1/s1/front.webp');

  const err200 = recorder(() => new Response('<Error><Code>InternalError</Code></Error>'));
  await assertRejects(() => new R2StorageAdapter({ ...CFG, fetch: err200.fetchFn }).copy('temp-scans/a/b.webp', 'users/a/b.webp'));
  const err404 = recorder(() => new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 }));
  await assertRejects(() => new R2StorageAdapter({ ...CFG, fetch: err404.fetchFn }).copy('temp-scans/a/b.webp', 'users/a/b.webp'));
});

Deno.test('R2 deletePrefix refuses unsafe prefixes without any request', async () => {
  const rec = recorder(() => new Response(PAGE_2));
  const r2 = new R2StorageAdapter({ ...CFG, fetch: rec.fetchFn });
  await assertRejects(() => r2.deletePrefix('../etc/'), Error, 'unsafe storage key');
  await assertRejects(() => r2.deletePrefix('temp-scans/../users/'), Error, 'unsafe storage key');
  assertEquals(rec.calls.length, 0);
});
