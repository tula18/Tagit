import { checkEnvHeader, deviceHeaders, withTimeout } from './api';

jest.mock('./supabase', () => ({ getSupabase: () => ({}) }));
const mockAttestation = {
  platform: 'android',
  getStableLocalId: async () => 'stable-1',
  assert: jest.fn(async (): Promise<{ token: string; keyId?: string }> => ({ token: 'tok' })),
};
jest.mock('@/providers', () => ({ getProviders: () => ({ attestation: mockAttestation }) }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digestStringAsync: async () => 'h' }));

describe('x-tagit-app-env mismatch guard', () => {
  it('passes when envs match or the header is absent', () => {
    expect(checkEnvHeader('beta', 'beta')).toBeNull();
    expect(checkEnvHeader('prod', null)).toBeNull();
  });
  it('fails fast in beta/prod builds', () => {
    expect(() => checkEnvHeader('prod', 'dev')).toThrow();
    expect(() => checkEnvHeader('beta', 'prod')).toThrow();
  });
  it('only reports (does not throw) in dev', () => {
    expect(checkEnvHeader('dev', 'beta')).toEqual(expect.any(String));
  });
});

describe('device headers never hard-block a request', () => {
  it('attaches the assertion when the device can produce one', async () => {
    mockAttestation.assert.mockResolvedValueOnce({ token: 'tok', keyId: 'k1' });
    expect(await deviceHeaders('{}')).toEqual({
      'x-tagit-platform': 'android',
      'x-tagit-device': 'stable-1',
      'x-tagit-assertion': 'tok',
      'x-tagit-key-id': 'k1',
    });
  });
  it('sends the request without an assertion when attestation fails (server → unverified)', async () => {
    mockAttestation.assert.mockRejectedValueOnce(new Error('PLAY_INTEGRITY_NOT_CONFIGURED'));
    expect(await deviceHeaders('{}')).toEqual({ 'x-tagit-platform': 'android', 'x-tagit-device': 'stable-1' });
  });
  it('gives up on a hanging native call', async () => {
    jest.useFakeTimers();
    const p = withTimeout(new Promise(() => undefined), 10_000);
    jest.advanceTimersByTime(10_000);
    await expect(p).rejects.toThrow('ATTESTATION_TIMEOUT');
    jest.useRealTimers();
  });
});
