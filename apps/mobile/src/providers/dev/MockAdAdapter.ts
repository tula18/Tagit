/**
 * Dev rewarded ads: no AdMob account. Honors the Dev Menu "Ad NO_FILL" switch, then "plays" a 2-second
 * ad and asks dev-tools to send a signed SSV callback (same verifier as AdMob's ECDSA path, dev HMAC key)
 * to the local /admob-ssv — so ad credit always goes through the real server-side verification.
 */
import { callFunction } from '@/lib/api';

import type { AdAdapter, RewardedAdOutcome } from '../types';

export const MOCK_AD_MS = 2000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function noFill(): Promise<boolean> {
  const r = await callFunction<{ settings: { ad_no_fill: boolean } }>('dev-tools', { action: 'set', patch: {} });
  return r.settings.ad_no_fill;
}

export class MockAdAdapter implements AdAdapter {
  readonly name = 'MockAdAdapter';
  readonly isMock = true;

  async preload(): Promise<boolean> {
    return !(await noFill());
  }

  async showRewarded(adSession: string, _userId: string): Promise<RewardedAdOutcome> {
    if (await noFill()) return 'no_fill';
    await sleep(MOCK_AD_MS);
    const r = await callFunction<{ no_fill?: boolean }>('dev-tools', { action: 'simulate-ad-reward', ad_session: adSession });
    return r.no_fill ? 'no_fill' : 'rewarded';
  }
}
