import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mockEnv = { appEnv: 'dev' as 'dev' | 'staging' | 'beta' | 'prod' };
jest.mock('@/providers/config', () => ({ getClientEnv: () => mockEnv }));

// eslint-disable-next-line import/first -- the mock above must be registered before flags.ts loads
import { marketMode, marketRoutesEnabled, parseFlag, priceCheckInScan, resolveFlags, tabsFor } from './flags';

const raw = (m?: string, w?: string) => ({ EXPO_PUBLIC_ENABLE_MARKET: m, EXPO_PUBLIC_ENABLE_MARKET_WAITLIST: w });

describe('Market launch flags', () => {
  it('parses booleans, falling back on anything else', () => {
    expect(parseFlag('true', false)).toBe(true);
    expect(parseFlag(' 1 ', false)).toBe(true);
    expect(parseFlag('FALSE', true)).toBe(false);
    expect(parseFlag('off', true)).toBe(false);
    expect(parseFlag(undefined, true)).toBe(true);
    expect(parseFlag('maybe', false)).toBe(false);
  });

  it('defaults: dev → Market on, waitlist off; beta/prod → both off', () => {
    expect(resolveFlags('dev', raw())).toEqual({ enableMarket: true, enableWaitlist: false });
    expect(resolveFlags('beta', raw())).toEqual({ enableMarket: false, enableWaitlist: false });
    expect(resolveFlags('prod', raw())).toEqual({ enableMarket: false, enableWaitlist: false });
    expect(resolveFlags('prod', raw('true', 'false'))).toEqual({ enableMarket: true, enableWaitlist: false });
    expect(resolveFlags('dev', raw('false', 'true'))).toEqual({ enableMarket: false, enableWaitlist: true });
  });

  it.each([
    ['State A', false, false, 'off', ['price', 'index', 'me'], false, false],
    ['State B', false, true, 'waitlist', ['market', 'index', 'me'], true, false],
    ['State C', true, false, 'live', ['market', 'index', 'me'], true, true],
    ['State C (waitlist ignored)', true, true, 'live', ['market', 'index', 'me'], true, true],
  ] as const)('%s: tabs, Scan toggle and Market routes', (_n, enableMarket, enableWaitlist, mode, tabs, toggle, routes) => {
    const m = marketMode({ enableMarket, enableWaitlist });
    expect(m).toBe(mode);
    expect(tabsFor(m)).toEqual(tabs);
    expect(priceCheckInScan(m)).toBe(toggle);
    expect(marketRoutesEnabled(m)).toBe(routes);
  });

  it('EAS profiles and .env examples ship the agreed defaults', () => {
    const eas = JSON.parse(readFileSync(join(__dirname, '../../eas.json'), 'utf8')) as { build: Record<string, { env: Record<string, string> }> };
    expect(eas.build.development!.env).toMatchObject({ EXPO_PUBLIC_ENABLE_MARKET: 'true', EXPO_PUBLIC_ENABLE_MARKET_WAITLIST: 'false' });
    for (const p of ['preview', 'production']) {
      expect(eas.build[p]!.env).toMatchObject({ EXPO_PUBLIC_ENABLE_MARKET: 'false', EXPO_PUBLIC_ENABLE_MARKET_WAITLIST: 'false' });
    }
    const beta = readFileSync(join(__dirname, '../../../../.env.beta.example'), 'utf8');
    expect(beta).toMatch(/^EXPO_PUBLIC_ENABLE_MARKET=false$/m);
    expect(beta).toMatch(/^EXPO_PUBLIC_ENABLE_MARKET_WAITLIST=false$/m);
    const dev = readFileSync(join(__dirname, '../../../../.env.example'), 'utf8');
    expect(dev).toMatch(/^EXPO_PUBLIC_ENABLE_MARKET=true$/m);
    expect(dev).toMatch(/^EXPO_PUBLIC_ENABLE_MARKET_WAITLIST=false$/m);
  });
});

type Flags = typeof import('./flags');
type Store = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void> };
function fresh(): { f: Flags; store: Store } {
  let f!: Flags;
  let store!: Store;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- fresh module registry per test
    f = require('./flags') as Flags;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- same registry as flags.ts
    const m = require('@react-native-async-storage/async-storage') as Store & { default?: Store };
    store = m.default ?? m;
  });
  return { f, store };
}

describe('dev override', () => {
  afterEach(() => (mockEnv.appEnv = 'dev'));

  it('switches states live in dev and persists', async () => {
    mockEnv.appEnv = 'dev';
    const { f, store } = fresh();
    expect(f.getMarketMode()).toBe(f.marketMode(f.resolveFlags('dev', f.rawFlagEnv)));
    await f.setDevFlagOverride({ enableMarket: false, enableWaitlist: true });
    expect(f.getMarketMode()).toBe('waitlist');
    expect(JSON.parse((await store.getItem('tagit.devFlags'))!)).toEqual({ enableMarket: false, enableWaitlist: true });
    await f.setDevFlagOverride({ enableWaitlist: false });
    expect(f.getMarketMode()).toBe('off');
    await f.setDevFlagOverride(null);
    expect(f.hasDevFlagOverride()).toBe(false);
    expect(await store.getItem('tagit.devFlags')).toBeNull();
  });

  it('restores the persisted override at startup (dev)', async () => {
    const { f, store } = fresh();
    await store.setItem('tagit.devFlags', JSON.stringify({ enableMarket: false, enableWaitlist: false }));
    await f.loadDevFlagOverride();
    expect(f.getMarketMode()).toBe('off');
    await f.setDevFlagOverride(null);
  });

  it('also previews in staging (Staging tools)', async () => {
    mockEnv.appEnv = 'staging';
    const { f } = fresh();
    await f.setFlagOverride({ enableMarket: true, enableWaitlist: false });
    expect(f.getMarketMode()).toBe('live');
    expect(f.hasFlagOverride()).toBe(true);
    await f.setFlagOverride(null);
    expect(f.getMarketFlags()).toEqual(f.resolveFlags('staging', f.rawFlagEnv));
  });

  it('is ignored in beta / prod', async () => {
    mockEnv.appEnv = 'prod';
    const { f, store } = fresh();
    await store.setItem('tagit.devFlags', JSON.stringify({ enableMarket: true }));
    await f.loadDevFlagOverride();
    await f.setDevFlagOverride({ enableMarket: true });
    expect(f.getMarketFlags()).toEqual(f.resolveFlags('prod', f.rawFlagEnv));
    expect(f.hasDevFlagOverride()).toBe(false);
  });
});
