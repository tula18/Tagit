/**
 * Caller device identity for Market functions: assertion trust (soft — never blocks) + the peppered
 * device_key, and a privacy-preserving IP bucket (/24 IPv4, /48 IPv6, peppered hash) for report
 * corroboration and feed rate limits.
 */
import { deviceKey as computeDeviceKey, sha256Hex } from './crypto.ts';
import { type AttestKeyStore, checkDeviceAssertion, DEVICE_HEADERS } from './deviceAssertion.ts';
import type { ServerEnv } from './env.ts';
import type { DeviceTrust, ServerProviders } from './providers/types.ts';

export interface DeviceIdentity {
  trust: DeviceTrust;
  deviceKey: string | null;
}

export async function deviceIdentity(
  req: Request,
  raw: string,
  env: ServerEnv,
  providers: ServerProviders,
  keys: AttestKeyStore,
): Promise<DeviceIdentity> {
  const device = await checkDeviceAssertion(req, raw, providers.attestation, keys);
  const platform = req.headers.get(DEVICE_HEADERS.platform);
  const stable = req.headers.get(DEVICE_HEADERS.stableId);
  const pepper = env.get('DEVICE_KEY_PEPPER');
  let deviceKey: string | null = null;
  if (pepper && stable && /^[A-Za-z0-9._-]{8,128}$/.test(stable) && (platform === 'ios' || platform === 'android') && device.trust !== 'failed') {
    deviceKey = await computeDeviceKey(pepper, platform, stable);
  }
  return { trust: device.trust, deviceKey };
}

export function clientIp(req: Request): string | null {
  const raw = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0];
  return raw?.trim() || null;
}

/** Network-prefix bucket, hashed so raw IPs are never stored. */
export async function ipBucket(req: Request, pepper: string | undefined): Promise<string> {
  const ip = clientIp(req);
  if (!ip) return 'unknown';
  let prefix: string;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) prefix = ip.split('.').slice(0, 3).join('.');
  else if (ip.includes(':')) prefix = ip.toLowerCase().split(':').slice(0, 3).join(':');
  else return 'unknown';
  return (await sha256Hex(`${pepper ?? ''}|ip|${prefix}`)).slice(0, 16);
}
