import { AppIntegrityAttestationAdapter, type AttestationDeps, type IntegrityNative } from './AppIntegrityAttestationAdapter';

jest.mock('@expo/app-integrity', () => ({}));
jest.mock('expo-application', () => ({ getAndroidId: () => 'aid' }));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../../../modules/device-check', () => ({ generateDeviceCheckToken: async () => null }));

function memStore() {
  const m = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => m.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => void m.set(k, v),
    deleteItemAsync: async (k: string) => void m.delete(k),
    m,
  };
}

function native(over: Partial<IntegrityNative> = {}): IntegrityNative {
  return {
    isSupported: true,
    generateKeyAsync: jest.fn(async () => 'key-1'),
    attestKeyAsync: jest.fn(async (k: string, c: string) => `att(${k},${c})`),
    generateAssertionAsync: jest.fn(async (k: string, c: string) => `asr(${k},${c})`),
    prepareIntegrityTokenProviderAsync: jest.fn(async () => undefined),
    requestIntegrityCheckAsync: jest.fn(async (h: string) => `pi(${h})`),
    ...over,
  };
}

function make(platform: 'ios' | 'android', over: Partial<AttestationDeps> = {}) {
  const store = memStore();
  const deps: AttestationDeps = {
    platform,
    cloudProjectNumber: '123',
    native: native(),
    store,
    androidId: () => (platform === 'android' ? 'android-id-1' : null),
    uuid: () => 'uuid-1',
    sha256Hex: async (s) => `h(${s})`,
    deviceCheckToken: async () => 'dc-token',
    ...over,
  };
  return { a: new AppIntegrityAttestationAdapter(deps), deps, store };
}

describe('AppIntegrityAttestationAdapter (fakes; live device runs are Phase 6)', () => {
  it('iOS: Keychain UUID is created once and reused', async () => {
    const { a, store } = make('ios');
    expect(await a.getStableLocalId()).toBe('uuid-1');
    store.m.set('tagit.device.stable_id', 'persisted');
    expect(await a.getStableLocalId()).toBe('persisted');
    expect(a.isMock).toBe(false);
  });

  it('Android: ANDROID_ID, with Keystore UUID fallback', async () => {
    expect(await make('android').a.getStableLocalId()).toBe('android-id-1');
    expect(await make('android', { androidId: () => null }).a.getStableLocalId()).toBe('uuid-1');
  });

  it('iOS attest: fresh App Attest key + DeviceCheck token, key id persisted for assertions', async () => {
    const { a, store } = make('ios');
    await expect(a.assert('rh')).rejects.toThrow('APP_ATTEST_NOT_REGISTERED');
    expect(await a.attest('nonce-1')).toEqual({ token: 'att(key-1,nonce-1)', keyId: 'key-1', deviceCheckToken: 'dc-token' });
    expect(store.m.get('tagit.appattest.key_id')).toBe('key-1');
    expect(await a.assert('rh')).toEqual({ token: 'asr(key-1,rh)', keyId: 'key-1' });
  });

  it('iOS attest fails fast when App Attest is unsupported (server degrades trust)', async () => {
    await expect(make('ios', { native: native({ isSupported: false }) }).a.attest('n')).rejects.toThrow('APP_ATTEST_UNSUPPORTED');
  });

  it('Android: prepares Play Integrity once, binds the hashed challenge', async () => {
    const { a, deps } = make('android');
    expect(await a.attest('nonce')).toEqual({ token: 'pi(h(nonce))' });
    expect(await a.assert('rh')).toEqual({ token: 'pi(rh)' });
    expect(deps.native.prepareIntegrityTokenProviderAsync).toHaveBeenCalledTimes(1);
    expect(deps.native.prepareIntegrityTokenProviderAsync).toHaveBeenCalledWith('123');
  });

  it('Android: re-prepares once on ERR_APP_INTEGRITY_PROVIDER_INVALID, rethrows other errors', async () => {
    let calls = 0;
    const n = native({
      requestIntegrityCheckAsync: jest.fn(async (h: string) => {
        calls++;
        if (calls === 1) throw Object.assign(new Error('stale'), { code: 'ERR_APP_INTEGRITY_PROVIDER_INVALID' });
        if (h === 'boom') throw Object.assign(new Error('net'), { code: 'ERR_APP_INTEGRITY_NETWORK_ERROR' });
        return `pi(${h})`;
      }),
    });
    const { a } = make('android', { native: n });
    expect(await a.assert('rh')).toEqual({ token: 'pi(rh)' });
    expect(n.prepareIntegrityTokenProviderAsync).toHaveBeenCalledTimes(2);
    await expect(a.assert('boom')).rejects.toThrow('net');
  });

  it('Android: a failed prepare is retried on the next call', async () => {
    let first = true;
    const n = native({
      prepareIntegrityTokenProviderAsync: jest.fn(async () => {
        if (first) {
          first = false;
          throw new Error('no play services');
        }
      }),
    });
    const { a } = make('android', { native: n });
    await expect(a.assert('x')).rejects.toThrow('no play services');
    expect(await a.assert('x')).toEqual({ token: 'pi(x)' });
  });
  it('Android without a Google Cloud project number fails fast and never calls Play', async () => {
    const { a, deps } = make('android', { cloudProjectNumber: '' });
    await expect(a.attest('n')).rejects.toThrow('PLAY_INTEGRITY_NOT_CONFIGURED');
    await expect(a.assert('h')).rejects.toThrow('PLAY_INTEGRITY_NOT_CONFIGURED');
    expect(deps.native.prepareIntegrityTokenProviderAsync).not.toHaveBeenCalled();
  });
});
