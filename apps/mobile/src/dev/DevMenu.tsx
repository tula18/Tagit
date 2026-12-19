/**
 * Dev Menu (APP_ENV=dev only; 5 taps on the Settings version number). Lives under src/dev/**, which
 * metro.config.js replaces with a throwing stub in every beta/prod bundle (§3.4.2).
 * Every control goes through the dev-tools Edge Function, so it changes the same server state the real
 * flows read: mock scenario/latency/AI failure, plan (signed simulated RevenueCat webhooks), packs,
 * quota resets, attestation tier, ad NO_FILL and the market region. The two Market launch flags are a
 * local override (lib/flags.ts) for live-previewing States A / B / C.
 */
import { DEV_MOCK_SCENARIOS, type DevMockScenario } from '@tagit/shared/env';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Linking, Pressable, StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Sheet } from '@/components/ui/Sheet';
import { BILLING_KEY, REFERRAL_KEY, useBilling } from '@/features/billing/api';
import { callFunction } from '@/lib/api';
import { hasDevFlagOverride, marketMode, setDevFlagOverride, useMarketFlags } from '@/lib/flags';
import { colors, metrics, radii, spacing } from '@/lib/theme';
import { assertDevOnly, getProviders } from '@/providers';
import { getClientEnv } from '@/providers/config';
import { MockAttestationAdapter } from '@/providers/dev/MockAttestationAdapter';

type Tier = 'strong' | 'degraded' | 'emulator';
interface DevSettings {
  scenario: DevMockScenario;
  latency_ms: number;
  ai_hard_failure: boolean;
  ad_no_fill: boolean;
  attestation_tier: Tier;
  market_region: 'IL' | 'US';
}

const PLANS = [
  ['free', 'free'],
  ['pro_monthly', 'proMonthly'],
  ['pro_annual', 'proAnnual'],
  ['trial', 'trial'],
] as const;
const EVENTS = ['CANCELLATION', 'BILLING_ISSUE', 'EXPIRATION', 'RENEWAL'] as const;
const RESETS = ['all', 'lifetime', 'monthly', 'ad', 'referral', 'price_check'] as const;
const LATENCIES = [0, 800, 2500, 6000] as const;
const INBUCKET = 'http://127.0.0.1:54324';

const dev = (body: Record<string, unknown>) => callFunction<Record<string, unknown>>('dev-tools', body);

export function DevMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const env = getClientEnv();
  assertDevOnly(env.appEnv, 'Dev Menu');
  const { t } = useTranslation();
  const qc = useQueryClient();
  const billing = useBilling();
  const [busy, setBusy] = useState<string | null>(null);
  const settings = useQuery({
    queryKey: ['dev-settings'],
    enabled: visible,
    queryFn: async () => (await dev({ action: 'set', patch: {} })).settings as DevSettings,
  });

  async function run(label: string, body: Record<string, unknown>) {
    setBusy(label);
    try {
      const r = await dev(body);
      if (r.settings) qc.setQueryData(['dev-settings'], r.settings);
      await Promise.all([qc.invalidateQueries({ queryKey: BILLING_KEY }), qc.invalidateQueries({ queryKey: REFERRAL_KEY })]);
    } catch (e) {
      Alert.alert('dev-tools', (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const set = (patch: Partial<DevSettings>) => run(Object.keys(patch)[0]!, { action: 'set', patch });
  const setTier = (tier: Tier) => {
    const att = getProviders().attestation;
    if (att instanceof MockAttestationAdapter) att.setTier(tier);
    void set({ attestation_tier: tier });
  };

  const flags = useMarketFlags();
  const mode = marketMode(flags);
  const s = settings.data;
  const b = billing.data;
  const providers = Object.entries(getProviders())
    .map(([slot, a]) => `${slot}: ${a.name}`)
    .join(' · ');

  return (
    <Sheet visible={visible} onClose={onClose} testID="dev-menu">
      <AppText variant="titleLg">{t('devMenu.title')}</AppText>
      <AppText variant="bodySm" style={styles.muted}>
        {`APP_ENV=${env.appEnv} · ${env.supabaseUrl}\n${providers}`}
      </AppText>
      <AppText variant="bodySm" testID="dev-billing">
        {b
          ? `plan=${b.proStatus}${b.productId ? ` (${b.productId})` : ''} · pack=${b.packBalance} · referral=${b.referralLiteBalance} · ad=${b.adLiteBalance} · ads ${b.adViewsMonth}v/${b.adScansMonth}s · ${b.region}`
          : '…'}
        {busy ? `  ⏳ ${busy}` : ''}
      </AppText>

      <View style={styles.flagBox} testID='dev-flags'>
        <AppText variant='labelCaps'>{t('devMenu.flags')}</AppText>
        <AppText variant='bodySm' style={{ color: colors.accent.emerald }} testID='dev-flag-state'>
          {t(`devMenu.flagState.${mode}`)}
        </AppText>
        <Toggle label='EXPO_PUBLIC_ENABLE_MARKET' value={flags.enableMarket} testID='dev-flag-market' onChange={(v) => void setDevFlagOverride({ enableMarket: v })} />
        <Toggle
          label='EXPO_PUBLIC_ENABLE_MARKET_WAITLIST'
          value={flags.enableWaitlist}
          testID='dev-flag-waitlist'
          onChange={(v) => void setDevFlagOverride({ enableWaitlist: v })}
        />
        {hasDevFlagOverride() ? <Chip label={t('devMenu.flagsDefault')} onPress={() => void setDevFlagOverride(null)} /> : null}
      </View>

      <Section title={t('devMenu.plan')}>
        {PLANS.map(([plan, key]) => (
          <Chip key={plan} label={t(`devMenu.plans.${key}`)} testID={`dev-plan-${plan}`} onPress={() => void run(plan, { action: 'billing-plan', plan })} />
        ))}
        {EVENTS.map((type) => (
          <Chip key={type} label={type} onPress={() => void run(type, { action: 'billing-event', type })} />
        ))}
      </Section>

      <Section title={t('devMenu.resetQuotas')}>
        <Chip label={t('devMenu.grantPack')} testID="dev-grant-pack" onPress={() => void run('grant-pack', { action: 'grant-pack' })} />
        {RESETS.map((what) => (
          <Chip key={what} label={`reset ${what}`} testID={`dev-reset-${what}`} onPress={() => void run(`reset ${what}`, { action: 'reset-quotas', what })} />
        ))}
      </Section>

      <Section title={t('devMenu.scenario')}>
        {DEV_MOCK_SCENARIOS.map((sc) => (
          <Chip key={sc} label={sc} selected={s?.scenario === sc} onPress={() => void set({ scenario: sc })} />
        ))}
      </Section>

      <Section title={t('devMenu.latency')}>
        {LATENCIES.map((ms) => (
          <Chip key={ms} label={String(ms)} selected={s?.latency_ms === ms} onPress={() => void set({ latency_ms: ms })} />
        ))}
      </Section>

      <Section title={t('devMenu.attestation')}>
        {(['strong', 'degraded', 'emulator'] as const).map((tier) => (
          <Chip key={tier} label={t(`devMenu.attestationTiers.${tier}`)} selected={s?.attestation_tier === tier} onPress={() => setTier(tier)} />
        ))}
      </Section>

      <Section title={t('devMenu.region')}>
        {(['IL', 'US'] as const).map((r) => (
          <Chip key={r} label={r} selected={s?.market_region === r} testID={`dev-region-${r}`} onPress={() => void set({ market_region: r })} />
        ))}
      </Section>

      <Toggle label={t('devMenu.aiFailure')} value={!!s?.ai_hard_failure} onChange={(v) => void set({ ai_hard_failure: v })} />
      <Toggle label={t('devMenu.adNoFill')} value={!!s?.ad_no_fill} testID="dev-no-fill" onChange={(v) => void set({ ad_no_fill: v })} />

      <Section title="Local services">
        <Chip label={t('devMenu.openInbox')} onPress={() => void Linking.openURL(INBUCKET)} />
        <Chip label={t('devMenu.seedMarket')} onPress={() => Alert.alert(t('devMenu.seedMarket'), 'Run on the dev machine:\n\npnpm seed:market\n\n(reset: npx supabase db reset && pnpm seed:market)')} />
      </Section>
    </Sheet>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing[2] }}>
      <AppText variant="labelCaps">{title}</AppText>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

function Chip({ label, onPress, selected, testID }: { label: string; onPress: () => void; selected?: boolean; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={[styles.chip, selected && styles.chipOn]}>
      <AppText variant="bodySm" style={selected ? { color: colors.accent.emerald } : undefined}>
        {label}
      </AppText>
    </Pressable>
  );
}

function Toggle({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  return (
    <View style={styles.toggle}>
      <AppText variant="bodyMd" style={{ flex: 1 }}>{label}</AppText>
      <Switch testID={testID} value={value} onValueChange={onChange} trackColor={{ true: colors.accent.emerald, false: colors.bg.surface2 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.text.secondary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: { borderRadius: radii.control, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, backgroundColor: colors.bg.surface2, paddingHorizontal: spacing[3], paddingVertical: spacing[2] },
  chipOn: { borderColor: colors.accent.emerald, backgroundColor: colors.accent.emeraldSoft },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  flagBox: { gap: spacing[2], padding: spacing[3], borderRadius: radii.control, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
});
