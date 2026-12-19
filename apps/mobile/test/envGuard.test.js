/**
 * Build-config guards (§3.4.2 rules 3–4):
 *  - EAS preview/production profiles can never resolve APP_ENV=dev (and development always is dev).
 *  - Metro swaps every src/dev/** and src/providers/dev/** module for the throwing stub outside dev.
 *  - app.config.ts omits dev-only config and rejects invalid envs.
 */
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const eas = JSON.parse(fs.readFileSync(path.join(ROOT, 'eas.json'), 'utf8'));

describe('EAS profile → APP_ENV mapping', () => {
  const expected = { development: 'dev', preview: 'beta', production: 'prod' };

  it.each(Object.entries(expected))('%s profile resolves APP_ENV=%s on client and server', (profile, env) => {
    const p = eas.build[profile];
    expect(p).toBeDefined();
    expect(p.env.APP_ENV).toBe(env);
    expect(p.env.EXPO_PUBLIC_APP_ENV).toBe(env);
  });

  it.each(['preview', 'production'])('%s can never resolve dev (no dev value, no dev client, no extends to development)', (profile) => {
    const p = eas.build[profile];
    expect(JSON.stringify(p.env)).not.toMatch(/"dev"/);
    expect(p.developmentClient).not.toBe(true);
    expect(p.extends).not.toBe('development');
  });
});

describe('metro dev-folder exclusion', () => {
  const { withDevExclusion, isDevOnlyPath } = require('../metro.config.js');
  const devFile = path.join(ROOT, 'src', 'providers', 'dev', 'MockBillingAdapter.ts');
  const devMenu = path.join(ROOT, 'src', 'dev', 'DevMenu.tsx');
  const realFile = path.join(ROOT, 'src', 'providers', 'real', 'index.ts');
  const stub = path.join(ROOT, 'src', 'providers', 'devStub.js');

  const resolverFor = (appEnv, filePath) => {
    const base = { resolver: { resolveRequest: () => ({ type: 'sourceFile', filePath }) } };
    return withDevExclusion(base, appEnv).resolver.resolveRequest({}, 'x', 'android');
  };

  it('classifies dev-only paths', () => {
    expect(isDevOnlyPath(devFile)).toBe(true);
    expect(isDevOnlyPath(devMenu)).toBe(true);
    expect(isDevOnlyPath(realFile)).toBe(false);
    expect(isDevOnlyPath(path.join(ROOT, 'src', 'devices.ts'))).toBe(false);
  });

  it.each(['beta', 'prod'])('replaces dev modules with the throwing stub when APP_ENV=%s', (appEnv) => {
    expect(resolverFor(appEnv, devFile).filePath).toBe(stub);
    expect(resolverFor(appEnv, devMenu).filePath).toBe(stub);
    expect(resolverFor(appEnv, realFile).filePath).toBe(realFile);
  });

  it('keeps dev modules when APP_ENV=dev', () => {
    expect(resolverFor('dev', devFile).filePath).toBe(devFile);
  });

  it('stub throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV on any access', () => {
    const mod = require(stub);
    expect(() => mod.createDevProviders).toThrow('DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV');
  });
});

describe('react-native.config.js (AdMob native SDK)', () => {
  const load = (appEnv) => {
    const saved = process.env.EXPO_PUBLIC_APP_ENV;
    process.env.EXPO_PUBLIC_APP_ENV = appEnv;
    try {
      let mod;
      jest.isolateModules(() => {
        mod = require('../react-native.config.js');
      });
      return mod;
    } finally {
      process.env.EXPO_PUBLIC_APP_ENV = saved;
    }
  };

  it('unlinks the AdMob native module in dev (it aborts launch without an app ID)', () => {
    expect(load('dev').dependencies['react-native-google-mobile-ads'].platforms).toEqual({ android: null, ios: null });
  });

  it.each(['beta', 'prod'])('links it in %s', (appEnv) => {
    expect(load(appEnv).dependencies['react-native-google-mobile-ads']).toBeUndefined();
  });
});

describe('app.config.ts', () => {
  const load = (env) => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      let mod;
      jest.isolateModules(() => {
        mod = require('../app.config.ts');
      });
      return (mod.default || mod)({ config: {} });
    } finally {
      process.env = saved;
    }
  };

  it('omits the AdMob plugin in dev even if IDs are present', () => {
    const cfg = load({ EXPO_PUBLIC_APP_ENV: 'dev', EXPO_PUBLIC_ADMOB_IOS_APP_ID: 'a', EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: 'b' });
    expect(JSON.stringify(cfg.plugins)).not.toContain('react-native-google-mobile-ads');
    expect(cfg.extra.appEnv).toBe('dev');
  });

  it('includes AdMob app IDs from env in beta', () => {
    const cfg = load({ EXPO_PUBLIC_APP_ENV: 'beta', EXPO_PUBLIC_ADMOB_IOS_APP_ID: 'a', EXPO_PUBLIC_ADMOB_ANDROID_APP_ID: 'b' });
    expect(JSON.stringify(cfg.plugins)).toContain('react-native-google-mobile-ads');
  });

  it('enables RTL, App Attest and the fixed bundle id', () => {
    const cfg = load({ EXPO_PUBLIC_APP_ENV: 'prod' });
    expect(cfg.ios.bundleIdentifier).toBe('app.tagit.mobile');
    expect(cfg.android.package).toBe('app.tagit.mobile');
    expect(cfg.ios.entitlements['com.apple.developer.devicecheck.appattest-environment']).toBe('production');
    expect(JSON.stringify(cfg.plugins)).toContain('"supportsRTL":true');
    expect(cfg.ios.privacyManifests.NSPrivacyAccessedAPITypes.length).toBeGreaterThan(0);
  });

  it('App Links claim only referral paths', () => {
    const cfg = load({ EXPO_PUBLIC_APP_ENV: 'prod' });
    expect(cfg.android.intentFilters[0].data).toEqual([{ scheme: 'https', host: 'tagit.app', pathPrefix: '/r/' }]);
    expect(cfg.ios.associatedDomains).toEqual(['applinks:tagit.app']);
  });

  it('rejects an unknown APP_ENV', () => {
    expect(() => load({ EXPO_PUBLIC_APP_ENV: 'stage' })).toThrow('INVALID_APP_ENV');
  });
});
