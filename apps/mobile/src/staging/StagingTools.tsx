/**
 * Staging tools (APP_ENV=staging only; 5 taps on the Settings version number). The staging counterpart
 * of the dev-only Dev Menu, with NO mock controls: everything here either reads real state or changes a
 * local, client-only preview. Lives under src/staging/**, which metro.config.js swaps for a throwing stub
 * in every beta/prod bundle (and check:bundle fails if it leaks).
 *   - Market launch flags: live preview of States A / B / C (local override, lib/flags.ts)
 *   - Services: the server's LIVE / SKIPPED report (GET /service-status) + the client adapters
 *   - IDs for debugging: user id, device stable id, market region (read-only; region comes from the server)
 */
import * as Clipboard from 'expo-clipboard';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Sheet } from '@/components/ui/Sheet';
import { useBilling } from '@/features/billing/api';
import { hasFlagOverride, marketMode, setFlagOverride, useMarketFlags } from '@/lib/flags';
import { getSupabase } from '@/lib/supabase';
import { colors, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';

import { useServiceStatus } from './useTesterPass';
import { getClientEnv } from '@/providers/config';

export function assertStagingOnly(appEnv: string): void {
  if (appEnv !== 'staging') throw new Error('STAGING_TOOLS_OUTSIDE_STAGING');
}

export function StagingTools({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const env = getClientEnv();
  assertStagingOnly(env.appEnv);
  const { t } = useTranslation();
  const flags = useMarketFlags();
  const billing = useBilling();

  const status = useServiceStatus(visible);
  const ids = useQuery({
    queryKey: ['staging-ids'],
    enabled: visible,
    queryFn: async () => ({
      user: (await getSupabase().auth.getSession()).data.session?.user.id ?? '—',
      device: await getProviders().attestation.getStableLocalId(),
    }),
  });

  const adapters = Object.entries(getProviders())
    .map(([slot, a]) => `${slot}: ${a.name}`)
    .join(' · ');
  const s = status.data?.services;

  return (
    <Sheet visible={visible} onClose={onClose} testID="staging-tools">
      <AppText variant="titleLg">{t('stagingTools.title')}</AppText>
      <AppText variant="bodySm" style={styles.muted}>
        {`APP_ENV=${env.appEnv} · ${env.supabaseUrl}\n${adapters}`}
      </AppText>

      <View style={styles.box} testID="staging-flags">
        <AppText variant="labelCaps">{t('devMenu.flags')}</AppText>
        <AppText variant="bodySm" style={{ color: colors.accent.emerald }}>
          {t(`devMenu.flagState.${marketMode(flags)}`)}
        </AppText>
        <Toggle label="EXPO_PUBLIC_ENABLE_MARKET" value={flags.enableMarket} onChange={(v) => void setFlagOverride({ enableMarket: v })} />
        <Toggle label="EXPO_PUBLIC_ENABLE_MARKET_WAITLIST" value={flags.enableWaitlist} onChange={(v) => void setFlagOverride({ enableWaitlist: v })} />
        {hasFlagOverride() ? <Chip label={t('devMenu.flagsDefault')} onPress={() => void setFlagOverride(null)} /> : null}
      </View>

      <View style={styles.box} testID="staging-services">
        <AppText variant="labelCaps">{t('stagingTools.services')}</AppText>
        {status.isError ? (
          <AppText variant="bodySm" style={styles.muted}>
            {t('stagingTools.servicesError')}
          </AppText>
        ) : !s ? (
          <AppText variant="bodySm" style={styles.muted}>
            …
          </AppText>
        ) : (
          <>
            <AppText variant="bodySm" style={{ color: colors.accent.emerald }}>{`LIVE: ${s.live.join(', ')}`}</AppText>
            <AppText variant="bodySm" style={styles.muted}>{`SKIPPED: ${s.skipped.join(', ')}`}</AppText>
          </>
        )}
        {status.data ? (
          <AppText variant="bodySm" testID="staging-tester" style={status.data.tester ? { color: colors.accent.emerald } : styles.muted}>
            {t(status.data.tester ? 'stagingTools.testerOn' : 'stagingTools.testerOff')}
          </AppText>
        ) : null}
        <Chip label={t('stagingTools.refresh')} onPress={() => void status.refetch()} />
      </View>

      <View style={styles.box} testID="staging-ids">
        <AppText variant="labelCaps">{t('stagingTools.ids')}</AppText>
        <IdRow label="user" value={ids.data?.user} />
        <IdRow label="device" value={ids.data?.device} />
        <IdRow label="region" value={billing.data?.region} />
      </View>
    </Sheet>
  );
}

function IdRow({ label, value }: { label: string; value: string | undefined }) {
  const { t } = useTranslation();
  return (
    <View style={styles.row}>
      <AppText variant="bodySm" style={{ flex: 1 }} selectable>{`${label}: ${value ?? '…'}`}</AppText>
      {value ? <Chip label={t('stagingTools.copy')} onPress={() => void Clipboard.setStringAsync(value)} /> : null}
    </View>
  );
}

function Chip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.chip}>
      <AppText variant="bodySm">{label}</AppText>
    </Pressable>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <AppText variant="bodyMd" style={{ flex: 1 }}>
        {label}
      </AppText>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent.emerald, false: colors.bg.surface2 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.text.secondary },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  chip: {
    alignSelf: 'flex-start',
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
  },
  box: {
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
});
