/**
 * Screen 6 — Paywall & Extra Scans sheet (design-system §6, prototype paywallSheet()).
 * Flat #181B21-family sheet, Tagit Pro caps, headline, 3 value bullets, Annual (BEST VALUE · 7-DAY FREE
 * TRIAL) / Monthly plan cards, CTA, then for non-subscribers: 5-Scan Pack | Watch Ad (n/2 ads in Israel),
 * the WhatsApp referral row (n/3 this month), and Restore · Terms · Privacy.
 * Every balance shown here is read back from the server after the action — the client never grants scans.
 */
import { adProgress, PRICES } from '@tagit/shared/billing';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, Share, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { CheckIcon, WhatsAppIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { ApiError } from '@/lib/api';
import { useLocale } from '@/lib/locale';
import { colors, extraColors, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';
import { isSkippedAdapter, isStagingSkipped } from '@/providers/skippedError';
import type { BillingProduct } from '@/providers/types';

import { fetchMyBilling, isGuest, purchase, restorePurchases, useBilling, useReferral, useRefreshBilling, watchRewardedAd } from './api';
import { closePaywall, usePaywall } from './paywallStore';

export const LEGAL_URLS = { privacy: 'https://tagit.app/privacy', terms: 'https://tagit.app/terms' } as const;

type Notice = { text: string; tone: 'ok' | 'warn' } | null;

const AD_ERROR_KEYS: Record<string, string> = {
  PRO_AD_FREE: 'paywall.proActive',
  AD_MONTHLY_CAP: 'paywall.adCap',
  RATE_LIMITED: 'errors.rateLimited',
  DEVICE_NOT_ATTESTED: 'paywall.adUnavailable',
};

export function PaywallSheet() {
  const { t } = useTranslation();
  const { currency } = useLocale();
  const { open, reason } = usePaywall();
  const billing = useBilling();
  const referral = useReferral(open);
  const refresh = useRefreshBilling();
  const [plan, setPlan] = useState<'pro_annual' | 'pro_monthly'>('pro_annual');
  const [busy, setBusy] = useState<null | 'buy' | 'pack' | 'ad' | 'restore' | 'invite'>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [noFill, setNoFill] = useState(false);

  useEffect(() => {
    if (open) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on every open only
  }, [open]);

  const prices = PRICES[currency === 'USD' ? 'US' : 'IL'];
  const snap = billing.data;
  const pro = !!snap?.isPro;
  const ads = adProgress(snap?.region ?? 'IL', snap?.adViewsMonth ?? 0, snap?.adScansMonth ?? 0);
  const refUsed = referral.data?.rewardedThisMonth ?? 0;
  const refCap = referral.data?.cap ?? 3;

  const close = () => {
    setNotice(null);
    setNoFill(false);
    closePaywall();
  };

  /** Purchases, ads and invites need an account: guests go to sign-in first. */
  async function requireAccount(): Promise<boolean> {
    if (!(await isGuest())) return true;
    close();
    router.push('/auth');
    return false;
  }

  // APP_ENV=staging: services that are not connected yet say so plainly instead of failing.
  const billingSkipped = isSkippedAdapter(getProviders().billing);
  const adsSkipped = isSkippedAdapter(getProviders().ads);
  const stagingNotice = (key: 'staging.purchasesSkipped' | 'staging.adsSkipped') => setNotice({ text: t(key), tone: 'warn' });

  async function buy(product: BillingProduct) {
    if (billingSkipped) return stagingNotice('staging.purchasesSkipped');
    if (!(await requireAccount())) return;
    setBusy(product === 'scan_pack_5' ? 'pack' : 'buy');
    setNotice(null);
    try {
      await purchase(product);
      await refresh();
      getProviders().telemetry.track('purchase', { product });
      setNotice({ text: t(product === 'scan_pack_5' ? 'paywall.packAdded' : 'paywall.welcomePro'), tone: 'ok' });
    } catch (e) {
      if (isStagingSkipped(e)) stagingNotice('staging.purchasesSkipped');
      else if ((e as Error).name !== 'PurchaseCancelledError') {
        getProviders().telemetry.captureException(e, { where: 'purchase', product });
        setNotice({ text: t('errors.generic'), tone: 'warn' });
      }
    } finally {
      setBusy(null);
    }
  }

  async function watchAd() {
    if (adsSkipped) return stagingNotice('staging.adsSkipped');
    if (!(await requireAccount())) return;
    setBusy('ad');
    setNotice(null);
    try {
      const before = snap?.adScansMonth ?? 0;
      const outcome = await watchRewardedAd();
      getProviders().telemetry.track('rewarded_ad', { outcome });
      if (outcome === 'no_fill') {
        setNoFill(true);
        setNotice({ text: t('paywall.adNoFill'), tone: 'warn' });
      } else if (outcome === 'rewarded') {
        // SSV is server-to-server: give the callback a moment in beta/prod, then read the result back.
        if (!getProviders().ads.isMock) await new Promise((r) => setTimeout(r, 1500));
        const after = await fetchMyBilling();
        await refresh();
        setNotice({ text: t(after.adScansMonth > before ? 'paywall.adScanAdded' : 'paywall.adHalf'), tone: 'ok' });
      }
    } catch (e) {
      if (isStagingSkipped(e)) return stagingNotice('staging.adsSkipped');
      const key = e instanceof ApiError ? AD_ERROR_KEYS[e.code] : undefined;
      if (!key) getProviders().telemetry.captureException(e, { where: 'rewarded-ad' });
      setNotice({ text: t(key ?? 'errors.generic'), tone: 'warn' });
    } finally {
      setBusy(null);
    }
  }

  async function invite() {
    if (!(await requireAccount())) return;
    const r = referral.data ?? (await referral.refetch()).data;
    if (!r) return;
    if (r.rewardedThisMonth >= r.cap) {
      setNotice({ text: t('paywall.referralCap'), tone: 'warn' });
      return;
    }
    setBusy('invite');
    try {
      const message = t('paywall.referralMessage', { link: r.link });
      const wa = `whatsapp://send?text=${encodeURIComponent(message)}`;
      if (await Linking.canOpenURL(wa).catch(() => false)) await Linking.openURL(wa);
      else await Share.share({ message });
      getProviders().telemetry.track('referral_invite', {});
      setNotice({ text: t('paywall.referralSent'), tone: 'ok' });
    } finally {
      setBusy(null);
    }
  }

  async function restore() {
    if (billingSkipped) return stagingNotice('staging.purchasesSkipped');
    if (!(await requireAccount())) return;
    setBusy('restore');
    try {
      await restorePurchases();
      await refresh();
      setNotice({ text: t('paywall.restored'), tone: 'ok' });
    } catch (e) {
      getProviders().telemetry.captureException(e, { where: 'restore' });
      setNotice({ text: t('errors.generic'), tone: 'warn' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet visible={open} onClose={close} testID="paywall">
      {billingSkipped || adsSkipped ? (
        <View testID="staging-notice" style={[styles.notice, { borderColor: colors.semantic.amberBorder }]}>
          <AppText variant="bodySm">{t('staging.paywallBanner')}</AppText>
        </View>
      ) : null}
      {(reason === 'quota_exhausted' || reason === 'price_check_limit') && !pro ? (
        <AppText variant="labelCaps" style={styles.center}>
          {t(reason === 'quota_exhausted' ? 'paywall.quotaExhausted' : 'paywall.priceCheckLimit')}
        </AppText>
      ) : null}
      <View style={{ gap: spacing[2] }}>
        <AppText variant="labelCaps" style={[styles.center, { color: colors.accent.emerald }]}>
          Tagit Pro
        </AppText>
        <AppText variant="titleLg" style={styles.center}>
          {t('paywall.headline')}
        </AppText>
      </View>

      <View style={{ gap: spacing[2] }}>
        {(['bulletScans', 'bulletSoldProof', 'bulletAdFree'] as const).map((k) => (
          <View key={k} style={styles.bullet}>
            <CheckIcon size={15} color={colors.accent.emerald} />
            <AppText variant="bodyMd">{t(`paywall.${k}`)}</AppText>
          </View>
        ))}
      </View>

      <View style={{ gap: spacing[2] }}>
        <PlanCard
          selected={plan === 'pro_annual'}
          onPress={() => setPlan('pro_annual')}
          badge={t('paywall.bestValueTrial')}
          title={t('paywall.annual')}
          sub={t('paywall.equivalentPerMonth', { price: prices.pro_annual_per_month })}
          price={t('paywall.perYear', { price: prices.pro_annual })}
          testID="plan-annual"
        />
        <PlanCard
          selected={plan === 'pro_monthly'}
          onPress={() => setPlan('pro_monthly')}
          title={t('paywall.monthly')}
          price={t('paywall.perMonth', { price: prices.pro_monthly })}
          testID="plan-monthly"
        />
      </View>

      <Button
        testID="paywall-cta"
        label={pro ? t('paywall.proActive') : plan === 'pro_annual' ? t('paywall.startTrial') : t('paywall.subscribe')}
        disabled={pro || !!busy}
        loading={busy === 'buy'}
        onPress={() => void buy(plan)}
      />

      {notice ? (
        <View testID="paywall-notice" style={[styles.notice, notice.tone === 'warn' && { borderColor: colors.semantic.amberBorder }]}>
          <AppText variant="bodySm">{notice.text}</AppText>
        </View>
      ) : null}

      {pro ? null : (
        <>
          <AppText variant="labelCaps" style={styles.center}>
            {t('paywall.orMore')}
          </AppText>
          <View style={styles.altRow}>
            <Pressable testID="buy-pack" accessibilityRole="button" disabled={!!busy} onPress={() => void buy('scan_pack_5')} style={styles.alt}>
              {busy === 'pack' ? (
                <ActivityIndicator color={colors.text.primary} />
              ) : (
                <>
                  <AppText variant="titleMd" numberOfLines={1}>
                    {t('paywall.scanPack', { price: prices.scan_pack_5 })}
                  </AppText>
                  <AppText variant="bodySm" style={styles.muted}>
                    {t('paywall.fullScans')}
                  </AppText>
                </>
              )}
            </Pressable>
            <Pressable
              testID="watch-ad"
              accessibilityRole="button"
              disabled={!!busy || ads.capped}
              onPress={() => void watchAd()}
              style={[styles.alt, ads.capped && styles.disabled]}
            >
              {busy === 'ad' ? (
                <>
                  <ActivityIndicator color={colors.accent.emerald} />
                  <AppText variant="bodySm" style={styles.muted}>
                    {t('paywall.adPlaying')}
                  </AppText>
                </>
              ) : (
                <>
                  <AppText variant="titleMd" numberOfLines={1}>
                    {t('paywall.watchAd')}
                  </AppText>
                  <AppText variant="bodySm" style={styles.muted}>
                    {ads.capped ? t('paywall.adCap') : t('paywall.adCounter', { used: ads.views, max: ads.per })}
                  </AppText>
                </>
              )}
            </Pressable>
          </View>

          <Pressable
            testID="invite-row"
            accessibilityRole="button"
            disabled={!!busy || refUsed >= refCap}
            onPress={() => void invite()}
            style={[styles.refRow, noFill && styles.refHighlight, refUsed >= refCap && styles.disabled]}
          >
            <View style={styles.waIcon}>
              <WhatsAppIcon size={18} color={colors.accent.emerald} />
            </View>
            <AppText variant="bodySm" style={{ flex: 1 }}>
              {t('paywall.inviteWhatsApp')}
            </AppText>
            <View style={styles.counter}>
              <AppText variant="tagMicro">{t('paywall.referralCounter', { used: refUsed })}</AppText>
            </View>
          </Pressable>

          {(snap?.region ?? 'IL') === 'IL' ? (
            <AppText variant="bodySm" style={[styles.center, styles.muted]}>
              {t('paywall.liteNote')}
            </AppText>
          ) : null}
        </>
      )}

      <View style={styles.legal}>
        <Pressable accessibilityRole="button" onPress={() => void restore()} disabled={!!busy} hitSlop={8}>
          <AppText variant="bodySm" style={styles.muted}>
            {t('paywall.restore')}
          </AppText>
        </Pressable>
        <AppText variant="bodySm" style={styles.dot}>
          ·
        </AppText>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(LEGAL_URLS.terms)} hitSlop={8}>
          <AppText variant="bodySm" style={styles.muted}>
            {t('paywall.terms')}
          </AppText>
        </Pressable>
        <AppText variant="bodySm" style={styles.dot}>
          ·
        </AppText>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(LEGAL_URLS.privacy)} hitSlop={8}>
          <AppText variant="bodySm" style={styles.muted}>
            {t('paywall.privacy')}
          </AppText>
        </Pressable>
      </View>
    </Sheet>
  );
}

function PlanCard(p: { selected: boolean; onPress: () => void; badge?: string; title: string; sub?: string; price: string; testID?: string }) {
  return (
    <Pressable testID={p.testID} accessibilityRole="radio" accessibilityState={{ selected: p.selected }} onPress={p.onPress} style={[styles.plan, p.selected && styles.planOn]}>
      {p.badge ? (
        <View style={styles.badge}>
          <AppText variant="tagMicro" style={{ color: colors.text.onEmerald }}>
            {p.badge}
          </AppText>
        </View>
      ) : null}
      <View style={styles.planRow}>
        <View style={[styles.radio, p.selected && styles.radioOn]} />
        <View style={{ flex: 1 }}>
          <AppText variant="titleItem">{p.title}</AppText>
          {p.sub ? (
            <AppText variant="bodySm" style={styles.muted}>
              {p.sub}
            </AppText>
          ) : null}
        </View>
        <AppText variant="titleItem" style={{ fontVariant: ['tabular-nums'] }}>
          {p.price}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  muted: { color: colors.text.secondary },
  dot: { color: extraColors.dotSeparator },
  disabled: { opacity: 0.45 },
  bullet: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  plan: { borderRadius: 12, backgroundColor: colors.bg.surface2, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, padding: spacing[4], gap: spacing[2] },
  planOn: { borderColor: colors.accent.emerald, backgroundColor: colors.accent.emeraldSoft },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  badge: { alignSelf: 'flex-start', backgroundColor: colors.accent.emerald, borderRadius: radii.microTag, paddingHorizontal: spacing[2], height: 18, justifyContent: 'center' },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: colors.border.hairlineStrong },
  radioOn: { borderColor: colors.accent.emerald, borderWidth: 5 },
  altRow: { flexDirection: 'row', gap: spacing[2] },
  alt: { flex: 1, minHeight: 64, borderRadius: radii.control, backgroundColor: colors.bg.surface2, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, alignItems: 'center', justifyContent: 'center', padding: spacing[2], gap: 2 },
  refRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], borderRadius: radii.control, backgroundColor: colors.bg.surface2, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, padding: spacing[3] },
  refHighlight: { borderColor: colors.accent.emerald },
  waIcon: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.accent.emeraldSoft, alignItems: 'center', justifyContent: 'center' },
  counter: { borderRadius: radii.microTag, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, paddingHorizontal: 7, paddingVertical: 3 },
  notice: { borderRadius: radii.control, backgroundColor: extraColors.toast, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, padding: spacing[3] },
  legal: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing[2], flexWrap: 'wrap' },
});
