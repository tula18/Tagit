/**
 * "Tagit Market — Coming Soon" (State B: ENABLE_MARKET=false, ENABLE_MARKET_WAITLIST=true).
 * "Notify me" saves market_waitlist_opt_in=true + timestamp on the caller's profile (guests too: an
 * anonymous session has a profile) and mirrors it locally, so the state shows offline and a failed
 * save is retried on the next visit.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { CheckIcon, ChatIcon, ShieldIcon, StorefrontIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { getSupabase } from '@/lib/supabase';
import { colors, extraColors, extraRadii, layout, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';

const KEY = 'tagit.marketWaitlist';
type Local = { optIn: boolean; at: string | null; synced: boolean };

async function saveServer(optIn: boolean): Promise<string | null> {
  const { data, error } = await getSupabase().rpc('set_market_waitlist', { p_opt_in: optIn });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

export async function readWaitlist(): Promise<Local | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Local) : null;
  } catch {
    return null;
  }
}

export function MarketComingSoon() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<Local | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      const local = await readWaitlist();
      setState(local);
      if (local && !local.synced) {
        // Retry a save that failed offline.
        try {
          const at = await saveServer(local.optIn);
          const next = { optIn: local.optIn, at: at ?? local.at, synced: true };
          await AsyncStorage.setItem(KEY, JSON.stringify(next));
          setState(next);
        } catch {
          /* stays pending */
        }
      }
    })();
  }, []);

  async function set(optIn: boolean) {
    setBusy(true);
    void Haptics.selectionAsync();
    let next: Local = { optIn, at: optIn ? new Date().toISOString() : null, synced: false };
    try {
      const at = await saveServer(optIn);
      next = { optIn, at: at ?? next.at, synced: true };
    } catch {
      /* kept locally; synced on the next visit */
    }
    await AsyncStorage.setItem(KEY, JSON.stringify(next));
    setState(next);
    setBusy(false);
    getProviders().telemetry.track(optIn ? 'market_waitlist_joined' : 'market_waitlist_left', { synced: next.synced });
  }

  const joined = !!state?.optIn;
  const since = state?.at ? new Date(state.at).toLocaleDateString(i18n.language === 'he' ? 'he-IL' : 'en-GB', { day: 'numeric', month: 'short' }) : '';

  return (
    <ScrollView style={styles.root} contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing[6], paddingBottom: insets.bottom + metrics.tabBarHeight + spacing[6] }]} testID="market-coming-soon">
      <View style={styles.badgeRow}>
        <AppText variant="labelCaps" style={{ color: colors.accent.emerald }}>
          Tagit Market
        </AppText>
        <View style={styles.soon}>
          <AppText variant="tagMicro" style={{ color: colors.accent.emerald }}>
            {t('market.soon.badge')}
          </AppText>
        </View>
      </View>
      <AppText variant="titleLg">{t('market.soon.title')}</AppText>
      <AppText variant="bodyMd" style={{ color: colors.text.secondary }}>
        {t('market.soon.body')}
      </AppText>

      <View style={styles.list}>
        {[
          { icon: StorefrontIcon, title: 'market.soon.fee', body: 'market.soon.feeBody' },
          { icon: ShieldIcon, title: 'market.soon.verified', body: 'market.soon.verifiedBody' },
          { icon: ChatIcon, title: 'market.soon.chat', body: 'market.soon.chatBody' },
        ].map(({ icon: Icon, title, body }, i) => (
          <View key={title} style={[styles.row, i > 0 && styles.divider]}>
            <View style={styles.iconBox}>
              <Icon size={18} color={colors.accent.emerald} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="titleItem">{t(title)}</AppText>
              <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
                {t(body)}
              </AppText>
            </View>
          </View>
        ))}
      </View>

      {joined ? (
        <View style={styles.joined} testID="waitlist-joined">
          <CheckIcon size={18} color={colors.accent.emerald} />
          <View style={{ flex: 1 }}>
            <AppText variant="titleItem">{t('market.soon.joined')}</AppText>
            <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
              {state?.synced ? t('market.soon.joinedSince', { date: since }) : t('market.soon.pendingSync')}
            </AppText>
          </View>
        </View>
      ) : null}
      {joined ? (
        <Button variant="ghost" label={t('market.soon.leave')} loading={busy} onPress={() => void set(false)} testID="waitlist-leave" />
      ) : (
        <Button label={t('market.soon.notify')} loading={busy} onPress={() => void set(true)} testID="waitlist-join" />
      )}
      <AppText variant="bodySm" style={styles.hint}>
        {t('market.soon.meanwhile')}
      </AppText>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  content: { paddingHorizontal: layout.screenPadding, gap: layout.sectionGap },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  soon: {
    height: metrics.microTagHeight,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    borderRadius: extraRadii.stepChip,
    borderWidth: metrics.hairline,
    borderColor: extraColors.greatDealBorder,
    backgroundColor: colors.accent.emeraldSoft,
  },
  list: {
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    paddingHorizontal: layout.cardPadding,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[4] },
  divider: { borderTopWidth: metrics.hairline, borderTopColor: colors.border.divider },
  iconBox: { width: 36, height: 36, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent.emeraldSoft },
  joined: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[4],
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: extraColors.greatDealBorder,
    backgroundColor: colors.accent.emeraldSoft,
  },
  hint: { color: colors.text.muted, textAlign: 'center' },
});
