/**
 * Settings: language (RTL flip + reload), currency, Tagit Pro status + restore, Blocked users,
 * Safe Deal guide, Privacy / Terms / Support, Delete Account (type DELETE), version.
 * 5 taps on the version number = Dev Menu, dev only: src/dev/** is a throwing stub in beta/prod
 * bundles and the require below is never reached there.
 */
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { ChevronIcon } from '@/components/icons';
import { BlockedUsersSheet, DeleteAccountSheet, SafeDealSheet } from '@/features/account/AccountSheets';
import { restorePurchases, useBilling, useRefreshBilling } from '@/features/billing/api';
import { LEGAL_URLS } from '@/features/billing/PaywallSheet';
import { openPaywall } from '@/features/billing/paywallStore';
import type { AppCurrency, AppLanguage } from '@/i18n';
import { currentSession } from '@/lib/auth';
import { applyLanguage } from '@/lib/direction';
import { marketRoutesEnabled, useMarketMode } from '@/lib/flags';
import { setCameraBlur, useCameraBlurSetting } from '@/lib/cameraPrefs';
import { useLocale } from '@/lib/locale';
import { mirrorIfRTL } from '@/lib/rtl';
import { getSupabase } from '@/lib/supabase';
import { colors, metrics, radii, spacing } from '@/lib/theme';
import { assertDevOnly } from '@/providers';
import { getClientEnv } from '@/providers/config';

/** Public support inbox (Guideline 1.2 contact). Not a secret; documented in .env.example. */
const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL || 'support@tagit.app';

type DevMenuProps = { visible: boolean; onClose: () => void };

function Row({
  label,
  hint,
  value,
  onPress,
  danger,
  testID,
}: {
  label: string;
  hint?: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  testID?: string;
}) {
  const title = (
    <AppText variant="bodyMd" style={danger ? { color: colors.semantic.coral } : undefined}>
      {label}
    </AppText>
  );
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.row, hint ? styles.rowHinted : null]}>
      {hint ? (
        <View style={styles.rowText}>
          {title}
          <AppText variant="bodySm" style={styles.hint}>
            {hint}
          </AppText>
        </View>
      ) : (
        title
      )}
      {value ? (
        <AppText variant="bodyMd" style={styles.value}>
          {value}
        </AppText>
      ) : null}
    </Pressable>
  );
}

export default function SettingsScreen() {
  const { t } = useTranslation();
  // Blocked users = Market chat moderation: only in Market State C. Safe Deal guide stays (useful for any second-hand deal).
  const marketLive = marketRoutesEnabled(useMarketMode());
  const { language, isRTL, currency, setCurrency } = useLocale();
  const cameraBlur = useCameraBlurSetting();
  const insets = useSafeAreaInsets();
  const taps = useRef({ count: 0, at: 0 });
  const env = getClientEnv();
  const version = Constants.expoConfig?.version ?? '0.0.0';
  const billing = useBilling();
  const refreshBilling = useRefreshBilling();
  const [sheet, setSheet] = useState<null | 'delete' | 'safe' | 'blocked' | 'dev' | 'staging'>(null);
  const [DevMenu, setDevMenu] = useState<ComponentType<DevMenuProps> | null>(null);
  const [StagingTools, setStagingTools] = useState<ComponentType<DevMenuProps> | null>(null);
  const close = () => setSheet(null);
  // Guests (anonymous session) get a Sign in row; it disappears once Google / Apple / email is linked.
  const [guest, setGuest] = useState(false);
  useEffect(() => {
    void currentSession().then((x) => setGuest(!!x?.user.is_anonymous));
    const { data } = getSupabase().auth.onAuthStateChange((_e, session) => setGuest(!!session?.user.is_anonymous));
    return () => data.subscription.unsubscribe();
  }, []);

  const b = billing.data;
  const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(language === 'he' ? 'he-IL' : 'en-US') : '');
  const proValue = !b?.isPro
    ? t('settings.proInactive')
    : b.proStatus === 'trial'
      ? `${t('settings.proTrial')} · ${t('settings.proUntil', { date: fmtDate(b.expiresAt) })}`
      : b.proStatus === 'cancelled'
        ? t('settings.proCancelled', { date: fmtDate(b.expiresAt) })
        : t('settings.proActive');

  const restore = async () => {
    try {
      await restorePurchases();
      await refreshBilling();
      Alert.alert(t('paywall.restored'));
    } catch {
      Alert.alert(t('errors.generic'));
    }
  };

  const chooseLanguage = () => {
    const next: AppLanguage = language === 'he' ? 'en' : 'he';
    Alert.alert(t('settings.language'), t('settings.restartNotice'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.continue'), onPress: () => void applyLanguage(next) },
    ]);
  };

  const chooseCurrency = () => setCurrency((currency === 'ILS' ? 'USD' : 'ILS') as AppCurrency);

  const onVersionTap = () => {
    if (env.appEnv !== 'dev' && env.appEnv !== 'staging') return; // Dead code in beta/prod.
    const now = Date.now();
    taps.current = now - taps.current.at < 1500 ? { count: taps.current.count + 1, at: now } : { count: 1, at: now };
    if (taps.current.count < 5) return;
    taps.current = { count: 0, at: 0 };
    if (env.appEnv === 'staging') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- staging-only module, loaded on demand
      if (!StagingTools) setStagingTools(() => (require('@/staging/StagingTools') as { StagingTools: ComponentType<DevMenuProps> }).StagingTools);
      setSheet('staging');
      return;
    }
    assertDevOnly(env.appEnv, 'Dev Menu');
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- dev-only module, loaded on demand
    if (!DevMenu) setDevMenu(() => (require('@/dev/DevMenu') as { DevMenu: ComponentType<DevMenuProps> }).DevMenu);
    setSheet('dev');
  };

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ paddingTop: insets.top + spacing[3], paddingBottom: insets.bottom + 120 }}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => router.back()} hitSlop={12} style={mirrorIfRTL(!isRTL)}>
          <ChevronIcon color={colors.text.primary} />
        </Pressable>
        <AppText variant="titleLg">{t('settings.title')}</AppText>
      </View>

      {guest ? (
        <View style={styles.card}>
          <Row testID="settings-sign-in" label={t('settings.signIn')} value={t('settings.guest')} onPress={() => router.push('/auth')} />
        </View>
      ) : null}

      <View style={styles.card}>
        <Row label={t('settings.language')} value={language === 'he' ? t('settings.languageHe') : t('settings.languageEn')} onPress={chooseLanguage} />
        <View style={styles.divider} />
        <Row label={t('settings.currency')} value={currency === 'ILS' ? t('settings.currencyIls') : t('settings.currencyUsd')} onPress={chooseCurrency} />
        <View style={styles.divider} />
        <Row
          testID="settings-camera-blur"
          label={t('settings.cameraBlur')}
          hint={t('settings.cameraBlurHint')}
          value={cameraBlur ? t('settings.on') : t('settings.off')}
          onPress={() => setCameraBlur(!cameraBlur)}
        />
      </View>

      <View style={[styles.card, { marginTop: spacing[4] }]}>
        <Row testID="settings-pro" label={t('settings.pro')} value={proValue} onPress={() => openPaywall()} />
        <View style={styles.divider} />
        <Row label={t('settings.restore')} onPress={() => void restore()} />
      </View>

      <View style={[styles.card, { marginTop: spacing[4] }]}>
        {marketLive ? (
          <>
            <Row label={t('settings.blockedUsers')} onPress={() => setSheet('blocked')} />
            <View style={styles.divider} />
          </>
        ) : null}
        <Row label={t('settings.safeDealGuide')} onPress={() => setSheet('safe')} />
      </View>

      <View style={[styles.card, { marginTop: spacing[4] }]}>
        <Row label={t('settings.privacy')} onPress={() => void Linking.openURL(LEGAL_URLS.privacy)} />
        <View style={styles.divider} />
        <Row label={t('settings.termsOfUse')} onPress={() => void Linking.openURL(LEGAL_URLS.terms)} />
        <View style={styles.divider} />
        <Row label={t('settings.support')} value={SUPPORT_EMAIL} onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=Tagit%20support`)} />
      </View>

      <View style={[styles.card, { marginTop: spacing[4] }]}>
        <Row testID="settings-delete" danger label={t('settings.deleteAccount')} onPress={() => setSheet('delete')} />
      </View>

      <Pressable onPress={onVersionTap} style={styles.version} accessibilityRole="text">
        <AppText variant="labelCaps">
          {t('settings.version', { version })}
          {env.appEnv === 'staging' ? ` · ${t('staging.badge')}` : ''}
        </AppText>
      </Pressable>

      <DeleteAccountSheet visible={sheet === 'delete'} onClose={close} onDeleted={() => void refreshBilling().then(() => router.replace('/'))} />
      <SafeDealSheet visible={sheet === 'safe'} onClose={close} />
      {marketLive ? <BlockedUsersSheet visible={sheet === 'blocked'} onClose={close} /> : null}
      {DevMenu ? <DevMenu visible={sheet === 'dev'} onClose={close} /> : null}
      {StagingTools ? <StagingTools visible={sheet === 'staging'} onClose={close} /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas, paddingHorizontal: spacing[4] },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], marginBottom: spacing[5] },
  card: {
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  rowHinted: { paddingVertical: spacing[3] },
  rowText: { flex: 1, gap: spacing[1], paddingEnd: spacing[3] },
  hint: { color: colors.text.secondary },
  row: {
    minHeight: metrics.optionRowMin + 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[4],
  },
  value: { color: colors.text.secondary },
  divider: { height: metrics.hairline, backgroundColor: colors.border.divider, marginHorizontal: spacing[4] },
  version: { alignItems: 'center', marginTop: spacing[7], paddingVertical: spacing[3] },
});
