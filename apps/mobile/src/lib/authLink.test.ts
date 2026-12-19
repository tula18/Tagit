import { isValidEmail, parseAuthCallback, signInOrLinkIdToken } from './authLink';

describe('parseAuthCallback', () => {
  it('ignores unrelated URLs', () => {
    expect(parseAuthCallback('https://example.com/auth/callback#access_token=a&refresh_token=b')).toBeNull();
    expect(parseAuthCallback('tagit://scan')).toBeNull();
  });
  it('parses implicit-flow sessions from the hash', () => {
    expect(parseAuthCallback('tagit://auth/callback#access_token=A&refresh_token=R&type=magiclink')).toEqual({ kind: 'session', accessToken: 'A', refreshToken: 'R' });
  });
  it('parses PKCE codes and OTP token hashes (incl. dev-client scheme)', () => {
    expect(parseAuthCallback('exp+tagit://auth/callback?code=C1')).toEqual({ kind: 'code', code: 'C1' });
    expect(parseAuthCallback('tagit:///auth/callback?token_hash=H&type=email')).toEqual({ kind: 'otp', tokenHash: 'H', type: 'email' });
    expect(parseAuthCallback('tagit://auth/callback?token_hash=H&type=recovery')).toBeNull();
  });
  it('surfaces errors, decoding + as space', () => {
    expect(parseAuthCallback('tagit://auth/callback?error=access_denied&error_description=Email+link+is+invalid')).toEqual({ kind: 'error', message: 'Email link is invalid' });
  });
});

describe('isValidEmail', () => {
  it('accepts normal addresses and rejects junk', () => {
    expect(isValidEmail(' you@example.com ')).toBe(true);
    expect(isValidEmail('you@example')).toBe(false);
    expect(isValidEmail('no spaces@x.io')).toBe(false);
  });
});

describe('signInOrLinkIdToken', () => {
  const client = (link: { code?: string; message: string } | null = null) => ({
    linkIdentity: jest.fn(async () => ({ error: link })),
    signInWithIdToken: jest.fn(async () => ({ error: null })),
    refreshSession: jest.fn(async () => ({ error: null })),
  });
  const creds = { provider: 'google' as const, token: 'id-token' };

  it('guest: links the identity (keeps scans) and refreshes the session', async () => {
    const c = client();
    await expect(signInOrLinkIdToken(c, true, creds)).resolves.toBe('linked');
    expect(c.linkIdentity).toHaveBeenCalledWith(creds);
    expect(c.refreshSession).toHaveBeenCalled();
    expect(c.signInWithIdToken).not.toHaveBeenCalled();
  });
  it('guest whose Google account already exists (or linking off): signs in to that account', async () => {
    for (const code of ['identity_already_exists', 'manual_linking_disabled']) {
      const c = client({ code, message: code });
      await expect(signInOrLinkIdToken(c, true, creds)).resolves.toBe('signed_in');
      expect(c.signInWithIdToken).toHaveBeenCalledWith(creds);
    }
  });
  it('guest: any other link error is surfaced, never silently switches account', async () => {
    const c = client({ code: 'bad_jwt', message: 'invalid id token' });
    await expect(signInOrLinkIdToken(c, true, creds)).rejects.toThrow('invalid id token');
    expect(c.signInWithIdToken).not.toHaveBeenCalled();
  });
  it('not a guest: plain sign-in', async () => {
    const c = client();
    await expect(signInOrLinkIdToken(c, false, { ...creds, provider: 'apple', nonce: 'n' })).resolves.toBe('signed_in');
    expect(c.linkIdentity).not.toHaveBeenCalled();
  });
});
