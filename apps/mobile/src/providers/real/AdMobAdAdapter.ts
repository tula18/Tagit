/**
 * AdMobAdAdapter (beta/prod): rewarded ads with server-side verification. The one-time ad_session from
 * /ad-session goes in SSV custom_data and the Supabase uid in user_id, so /admob-ssv can bind the reward.
 * The SDK is required lazily (its native code is linked only into beta/prod builds — react-native.config.js).
 */
import type { AdAdapter, RewardedAdOutcome } from '../types';

type AdsSdk = typeof import('react-native-google-mobile-ads');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sdk = (): AdsSdk => require('react-native-google-mobile-ads') as AdsSdk;

const isNoFill = (e: unknown) => /no[-_ ]?fill/i.test(String((e as { code?: string })?.code ?? (e as Error)?.message ?? e));

export class AdMobAdAdapter implements AdAdapter {
  readonly name = 'AdMobAdAdapter';
  readonly isMock = false;
  private started: Promise<unknown> | null = null;

  constructor(private readonly unitId: string) {}

  private load(ssv?: { userId: string; customData: string }) {
    const { RewardedAd, RewardedAdEventType, AdEventType } = sdk();
    const ad = RewardedAd.createForAdRequest(this.unitId, ssv ? { serverSideVerificationOptions: ssv } : {});
    const loaded = new Promise<typeof ad>((resolve, reject) => {
      const off: (() => void)[] = [];
      off.push(ad.addAdEventListener(RewardedAdEventType.LOADED, () => (off.forEach((f) => f()), resolve(ad))));
      off.push(ad.addAdEventListener(AdEventType.ERROR, (e) => (off.forEach((f) => f()), reject(e))));
    });
    ad.load();
    return loaded;
  }

  async preload(): Promise<boolean> {
    this.started ??= sdk().default().initialize();
    await this.started;
    try {
      await this.load();
      return true;
    } catch (e) {
      if (isNoFill(e)) return false;
      throw e;
    }
  }

  async showRewarded(adSession: string, userId: string): Promise<RewardedAdOutcome> {
    const { RewardedAdEventType, AdEventType } = sdk();
    let ad;
    try {
      ad = await this.load({ userId, customData: adSession });
    } catch (e) {
      if (isNoFill(e)) return 'no_fill';
      throw e;
    }
    return await new Promise<RewardedAdOutcome>((resolve) => {
      let earned = false;
      ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => (earned = true));
      ad.addAdEventListener(AdEventType.CLOSED, () => resolve(earned ? 'rewarded' : 'dismissed'));
      void ad.show();
    });
  }
}
