/**
 * Screen 5 — My Stuff: portfolio hero ("YOUR STUFF IS WORTH", 44px total, monthly delta, Share Card),
 * underline tabs Saved Items | My Listings. Listings: status, expiry, cross-post badges, 1-tap Renew,
 * Mark as Sold (final price → tagit_sold comps).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { CheckIcon, GearIcon, RefreshIcon, ShareIcon, TrendIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { Sheet } from '@/components/ui/Sheet';
import { fetchMyListings, fetchVault, markSold, type MyListing, renewListing } from '@/features/market/api';
import { StudioPhoto } from '@/features/market/components';
import { daysLeft, marketErrorKey, monthlyDelta, topItems, vaultCurrency, vaultTotal } from '@/features/market/marketLogic';
import { ShareCardModal } from '@/features/market/ShareCard';
import { useNow } from '@/features/market/useNow';
import { ApiError } from '@/lib/api';
import { marketRoutesEnabled, useMarketMode } from '@/lib/flags';
import { useLocale } from '@/lib/locale';
import { formatMoney, ltrInput } from '@/lib/rtl';
import { colors, extraRadii, layout, metrics, radii, spacing } from '@/lib/theme';

type Segment = 'saved' | 'listings';
const PLATFORM_LABEL: Record<string, string> = {
  yad2: 'Yad2',
  fb: 'Facebook',
  ebay: 'eBay',
};

export default function MyStuffScreen() {
  const { t } = useTranslation();
  const { currency: displayCurrency } = useLocale();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [pickedSegment, setSegment] = useState<Segment>('saved');
  // My Listings is Tagit Market UGC: shown only in Market State C (ENABLE_MARKET=true).
  const marketLive = marketRoutesEnabled(useMarketMode());
  const segment: Segment = marketLive ? pickedSegment : 'saved';
  const [share, setShare] = useState(false);
  const [soldFor, setSoldFor] = useState<MyListing | null>(null);
  const [soldPrice, setSoldPrice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const now = useNow();

  const vault = useQuery({
    queryKey: ['vault'],
    queryFn: fetchVault,
    retry: false,
  });
  const listings = useQuery({
    queryKey: ['my-listings'],
    queryFn: fetchMyListings,
    retry: false,
    enabled: marketLive,
  });
  useFocusEffect(
    useCallback(() => {
      void vault.refetch();
      if (marketLive) void listings.refetch();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- refetch on every focus
    }, [marketLive]),
  );

  const currency = vaultCurrency(vault.data ?? [], displayCurrency);
  const items = (vault.data ?? []).filter((i) => i.currency === currency);
  const total = vaultTotal(items);
  const delta = monthlyDelta(items, now);
  const mine = listings.data ?? [];
  const activeCount = mine.filter((l) => l.status === 'active').length;

  const renew = async (l: MyListing) => {
    setBusy(l.id);
    try {
      await renewListing(l.id);
      await qc.invalidateQueries({ queryKey: ['my-listings'] });
      Alert.alert(t('myStuff.renewed'));
    } catch (e) {
      Alert.alert(
        t(marketErrorKey(e instanceof ApiError ? e.code : ''), {
          max: e instanceof ApiError ? e.message : '',
        }),
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmSold = async () => {
    const amount = Number(soldPrice.replace(/[^\d.]/g, ''));
    if (!soldFor || !(amount > 0)) return Alert.alert(t('publish.priceInvalid'));
    setBusy(soldFor.id);
    try {
      await markSold(soldFor.id, amount);
      setSoldFor(null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['my-listings'] }), qc.invalidateQueries({ queryKey: ['market-feed'] })]);
    } catch {
      Alert.alert(t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + spacing[4],
          paddingHorizontal: layout.screenPadding,
          paddingBottom: metrics.tabBarHeight + insets.bottom + spacing[6],
        }}
        refreshControl={
          <RefreshControl
            refreshing={vault.isRefetching || listings.isRefetching}
            onRefresh={() => void Promise.all([vault.refetch(), listings.refetch()])}
            tintColor={colors.text.muted}
          />
        }
      >
        <View style={styles.header}>
          <AppText variant="titleLg">{t('myStuff.title')}</AppText>
          <Pressable accessibilityRole="button" accessibilityLabel={t('settings.title')} onPress={() => router.push('/me/settings')} hitSlop={12}>
            <GearIcon color={colors.text.secondary} />
          </Pressable>
        </View>

        <View style={styles.hero}>
          <View style={styles.between}>
            <AppText variant="labelCaps">{t('myStuff.worth')}</AppText>
            {items.length > 0 ? (
              <Pressable style={styles.shareTag} onPress={() => setShare(true)} accessibilityRole="button" testID="open-share-card">
                <ShareIcon size={13} color={colors.text.secondary} />
                <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
                  {t('myStuff.shareCard')}
                </AppText>
              </Pressable>
            ) : null}
          </View>
          <Money value={total} currency={currency} size={44} hero />
          <View style={styles.inlineRow}>
            {delta > 0 ? (
              <View style={styles.delta}>
                <TrendIcon size={13} color={colors.accent.emerald} />
                <AppText variant="bodySm" style={{ color: colors.accent.emerald }}>
                  {t('myStuff.monthlyDelta', {
                    delta: `+${formatMoney(delta, currency)}`,
                  })}
                </AppText>
              </View>
            ) : null}
            <AppText variant="bodySm" style={styles.muted}>
              {t('myStuff.itemCount', { count: items.length })}
            </AppText>
          </View>
        </View>

        <View style={styles.segments}>
          {(marketLive ? (['saved', 'listings'] as const) : (['saved'] as const)).map((s) => {
            const active = segment === s;
            return (
              <Pressable
                key={s}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setSegment(s)}
                style={[styles.segment, active && styles.segmentActive]}
              >
                <AppText
                  variant="bodyMd"
                  style={{
                    color: active ? colors.text.primary : colors.text.muted,
                  }}
                >
                  {t(s === 'saved' ? 'myStuff.savedItems' : 'myStuff.myListings')} · {s === 'saved' ? items.length : activeCount}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {segment === 'saved' ? (
          items.length ? (
            items.map((it) => (
              <View key={it.id} style={styles.row}>
                <View style={styles.thumb}>
                  <AppText variant="titleItem" style={styles.muted}>
                    {it.title.charAt(0)}
                  </AppText>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="titleItem" numberOfLines={1}>
                    {it.title}
                  </AppText>
                  {it.noEstimate ? (
                    <AppText variant="bodySm" style={styles.muted}>
                      {t('myStuff.noEstimate')}
                    </AppText>
                  ) : (
                    <Money value={it.value} currency={it.currency} size={16} />
                  )}
                  <AppText variant="bodySm" style={styles.muted}>
                    {[it.condition ? t(`result.conditions.${it.condition}`) : null, it.listed ? t('myStuff.active') : null].filter(Boolean).join(' · ')}
                  </AppText>
                </View>
              </View>
            ))
          ) : (
            <Empty title={t('myStuff.emptySaved')} body={t('myStuff.emptySavedBody')} />
          )
        ) : mine.length ? (
          mine.map((l) => {
            const left = daysLeft(l.expiresAt, now);
            const sold = l.status === 'sold';
            const expired = l.status === 'expired' || (l.status === 'active' && left === 0);
            return (
              <Pressable
                key={l.id}
                style={[styles.row, { alignItems: 'flex-start' }, sold && { opacity: 0.7 }]}
                onPress={() =>
                  router.push({
                    pathname: '/listing/[id]',
                    params: { id: l.id },
                  })
                }
              >
                <StudioPhoto uri={l.photoUrl} style={styles.photo} />
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.between}>
                    <AppText variant="titleItem" numberOfLines={1} style={{ flex: 1 }}>
                      {l.title}
                    </AppText>
                    {sold ? (
                      <View style={styles.soldTag}>
                        <CheckIcon size={11} color={colors.accent.emerald} />
                        <AppText variant="tagMicro" style={{ color: colors.accent.emerald }}>
                          {t('listing.sold')}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                  <Money value={sold && l.soldPrice ? l.soldPrice : l.askingPrice} currency={l.currency} size={16} />
                  <AppText
                    variant="bodySm"
                    style={{
                      color: l.moderation === 'approved' ? colors.text.muted : colors.semantic.amber,
                    }}
                  >
                    {sold
                      ? t('myStuff.listedAt', {
                          price: formatMoney(l.askingPrice, l.currency),
                        })
                      : l.moderation === 'pending'
                        ? t('listing.underReview')
                        : l.moderation === 'hidden_auto'
                          ? t('myStuff.hidden')
                          : l.moderation === 'rejected'
                            ? t('myStuff.rejected')
                            : expired
                              ? t('myStuff.expired')
                              : t('myStuff.expiresIn', { count: left })}
                  </AppText>
                  <View style={styles.xposts}>
                    <View style={[styles.xp, styles.xpOn]}>
                      <AppText variant="tagMicro" style={{ color: colors.accent.emerald }}>
                        {t('myStuff.tagit')} ✓
                      </AppText>
                    </View>
                    {Object.keys(PLATFORM_LABEL).map((p) => (
                      <View key={p} style={[styles.xp, l.crossPosted.includes(p) && styles.xpOn]}>
                        <AppText
                          variant="tagMicro"
                          style={{
                            color: l.crossPosted.includes(p) ? colors.accent.emerald : colors.text.muted,
                          }}
                        >
                          {PLATFORM_LABEL[p]}
                          {l.crossPosted.includes(p) ? ' ✓' : ''}
                        </AppText>
                      </View>
                    ))}
                  </View>
                  {!sold ? (
                    <View style={[styles.inlineRow, { marginTop: spacing[1] }]}>
                      {(expired || left <= 7) && l.moderation !== 'rejected' ? (
                        <Pressable style={styles.mini} onPress={() => void renew(l)} disabled={busy === l.id} accessibilityRole="button">
                          <RefreshIcon size={14} color={colors.text.primary} />
                          <AppText variant="bodySm">{t('myStuff.renew')}</AppText>
                        </Pressable>
                      ) : null}
                      {!expired && l.status === 'active' ? (
                        <Pressable
                          style={[styles.mini, styles.miniEm]}
                          onPress={() => {
                            setSoldPrice(String(Math.round(l.askingPrice)));
                            setSoldFor(l);
                          }}
                          accessibilityRole="button"
                        >
                          <CheckIcon size={14} color={colors.accent.emerald} />
                          <AppText variant="bodySm" style={{ color: colors.accent.emerald }}>
                            {t('myStuff.markSold')}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })
        ) : (
          <Empty title={t('myStuff.emptyListings')} body={t('myStuff.emptyListingsBody')} />
        )}
      </ScrollView>

      <ShareCardModal visible={share} onClose={() => setShare(false)} total={total} items={topItems(items)} currency={currency} />

      <Sheet visible={!!soldFor} onClose={() => setSoldFor(null)}>
        <AppText variant="titleMd">{t('myStuff.soldTitle')}</AppText>
        <AppText variant="bodySm" style={styles.muted}>
          {t('myStuff.soldBody')}
        </AppText>
        {soldFor ? (
          <AppText variant="bodyMd">
            {soldFor.title} ·{' '}
            {t('myStuff.listedAt', {
              price: formatMoney(soldFor.askingPrice, soldFor.currency),
            })}
          </AppText>
        ) : null}
        <AppText variant="labelCaps">{t('myStuff.finalPrice')}</AppText>
        <TextInput value={soldPrice} onChangeText={setSoldPrice} keyboardType="number-pad" maxLength={7} style={[styles.input, ltrInput]} />
        <Button label={t('myStuff.confirmSold')} loading={busy === soldFor?.id} onPress={() => void confirmSold()} />
      </Sheet>
    </View>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.empty}>
      <AppText variant="titleMd">{title}</AppText>
      <AppText variant="bodySm" style={styles.muted}>
        {body}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  hero: {
    marginTop: spacing[4],
    padding: layout.cardPadding,
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    gap: spacing[2],
  },
  between: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing[2],
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  shareTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing[2],
    height: 26,
    borderRadius: extraRadii.stepChip,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  delta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing[2],
    height: 24,
    borderRadius: extraRadii.stepChip,
    backgroundColor: colors.accent.emeraldSoft,
  },
  muted: { color: colors.text.muted },
  segments: {
    flexDirection: 'row',
    marginTop: spacing[5],
    marginBottom: spacing[2],
    borderBottomWidth: metrics.hairline,
    borderBottomColor: colors.border.divider,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing[3],
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  segmentActive: { borderBottomColor: colors.accent.emerald },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
    borderBottomWidth: metrics.hairline,
    borderBottomColor: colors.border.divider,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: extraRadii.frame,
    backgroundColor: colors.bg.frame,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photo: { width: 72, height: 72 },
  soldTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    height: metrics.microTagHeight,
    borderRadius: radii.microTag,
    borderWidth: metrics.hairline,
    borderColor: colors.border.emeraldSelected,
  },
  xposts: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  xp: {
    paddingHorizontal: 6,
    height: metrics.microTagHeight,
    justifyContent: 'center',
    borderRadius: radii.microTag,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  xpOn: { borderColor: colors.border.emeraldSelected },
  mini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  miniEm: { borderColor: colors.border.emeraldSelected },
  input: {
    minHeight: 48,
    color: colors.text.primary,
    fontSize: 17,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
  },
  empty: { alignItems: 'center', gap: spacing[1], paddingVertical: spacing[8] },
});
