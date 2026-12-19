/**
 * Screen 4 — Tagit Market feed: search + City/Radius pill + category chips, 2-column card grid,
 * radius results first then "More across Israel" (server fallback when < 10 local), infinite scroll.
 */
import { useInfiniteQuery } from '@tanstack/react-query';
import type { FeedListing } from '@tagit/shared/schemas';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { PinIcon, SearchIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { fetchFeed } from '@/features/market/api';
import { Chip, ListingCard } from '@/features/market/components';
import { locate, pickCity, PICKABLE_CITIES, useMarketPlace } from '@/features/market/location';
import { CATEGORY_CHIPS, type CategoryChip, RADII_KM, type RadiusKm } from '@/features/market/marketLogic';
import { useLocale } from '@/lib/locale';
import { inputAlign } from '@/lib/rtl';
import { colors, layout, metrics, radii, spacing } from '@/lib/theme';

type Row = { kind: 'pair'; items: FeedListing[]; key: string } | { kind: 'divider'; key: string };

/** Pairs cards into rows and inserts the "More across Israel" divider before the first fallback row. */
function toRows(items: FeedListing[]): Row[] {
  const rows: Row[] = [];
  const local = items.filter((i) => !i.fallback);
  const wide = items.filter((i) => i.fallback);
  const pair = (list: FeedListing[], tag: string) => {
    for (let i = 0; i < list.length; i += 2)
      rows.push({
        kind: 'pair',
        items: list.slice(i, i + 2),
        key: `${tag}-${list[i]!.id}`,
      });
  };
  pair(local, 'l');
  if (wide.length) rows.push({ kind: 'divider', key: 'divider' });
  pair(wide, 'w');
  return rows;
}

export default function MarketScreen() {
  const { t } = useTranslation();
  const { isRTL, language } = useLocale();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const place = useMarketPlace();
  const [chip, setChip] = useState<CategoryChip>('all');
  const [radius, setRadius] = useState<RadiusKm>(10);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [placeSheet, setPlaceSheet] = useState(false);

  useEffect(() => {
    void locate();
  }, []);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 350);
    return () => clearTimeout(id);
  }, [query]);

  const category = CATEGORY_CHIPS.find((c) => c.key === chip)!.categories;
  const feed = useInfiniteQuery({
    queryKey: ['market-feed', place.lat, place.lng, radius, category, debounced],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchFeed({
        lat: place.lat,
        lng: place.lng,
        radiusKm: radius,
        category,
        q: debounced,
        offset: pageParam,
      }),
    getNextPageParam: (last) => last.nextOffset ?? undefined,
  });
  const items = useMemo(() => feed.data?.pages.flatMap((p) => p.listings) ?? [], [feed.data]);
  const rows = useMemo(() => toRows(items), [items]);
  const cardWidth = (width - layout.screenPadding * 2 - layout.feedGap) / 2;
  const cityName = language === 'he' ? place.city.he : place.city.en;

  const header = (
    <View style={{ paddingTop: insets.top + spacing[3], gap: spacing[3] }}>
      <AppText variant="titleLg">{t('market.title')}</AppText>
      <View style={styles.searchRow}>
        <View style={styles.search}>
          <SearchIcon size={18} color={colors.text.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('market.searchPlaceholder')}
            placeholderTextColor={colors.text.muted}
            style={[styles.searchInput, inputAlign(isRTL)]}
            returnKeyType="search"
            accessibilityLabel={t('market.searchPlaceholder')}
          />
        </View>
        <Pressable style={styles.locPill} onPress={() => setPlaceSheet(true)} accessibilityRole="button" accessibilityLabel={t('market.radiusTitle')}>
          <PinIcon size={15} color={colors.accent.emerald} />
          <AppText variant="bodySm" numberOfLines={1}>
            {t('market.locationPill', { city: cityName, km: radius })}
          </AppText>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing[2] }}>
        {CATEGORY_CHIPS.map((c) => (
          <Chip key={c.key} label={t(`market.categories.${c.key}`)} active={chip === c.key} onPress={() => setChip(c.key)} />
        ))}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.root}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        ListHeaderComponent={header}
        contentContainerStyle={{
          paddingHorizontal: layout.screenPadding,
          paddingBottom: metrics.tabBarHeight + insets.bottom + spacing[6],
          gap: layout.feedGap,
        }}
        refreshControl={<RefreshControl refreshing={feed.isRefetching} onRefresh={() => void feed.refetch()} tintColor={colors.text.muted} />}
        onEndReachedThreshold={0.6}
        onEndReached={() => feed.hasNextPage && !feed.isFetchingNextPage && void feed.fetchNextPage()}
        renderItem={({ item: row }) =>
          row.kind === 'divider' ? (
            <View style={styles.divider}>
              <View style={styles.rule} />
              <AppText variant="labelCaps">{t('market.moreAcrossIsrael')}</AppText>
              <View style={styles.rule} />
            </View>
          ) : (
            <View style={styles.pair}>
              {row.items.map((it) => (
                <ListingCard
                  key={it.id}
                  item={it}
                  width={cardWidth}
                  onPress={() =>
                    router.push({
                      pathname: '/listing/[id]',
                      params: { id: it.id },
                    })
                  }
                />
              ))}
            </View>
          )
        }
        ListEmptyComponent={
          feed.isLoading ? (
            <ActivityIndicator style={{ marginTop: spacing[8] }} color={colors.text.muted} />
          ) : feed.isError ? (
            <View style={styles.empty}>
              <AppText variant="titleMd">{t('market.loadError')}</AppText>
              <Button variant="secondary" label={t('market.retry')} onPress={() => void feed.refetch()} />
            </View>
          ) : (
            <View style={styles.empty}>
              <AppText variant="titleMd">{t('market.empty')}</AppText>
              <AppText variant="bodySm" style={styles.muted}>
                {t('market.emptyBody')}
              </AppText>
            </View>
          )
        }
        ListFooterComponent={feed.isFetchingNextPage ? <ActivityIndicator color={colors.text.muted} /> : undefined}
      />

      <Sheet visible={placeSheet} onClose={() => setPlaceSheet(false)}>
        <AppText variant="titleMd">{t('market.radiusTitle')}</AppText>
        <View style={styles.wrapRow}>
          {RADII_KM.map((km) => (
            <Chip key={km} label={t('market.radiusKm', { km })} active={radius === km} onPress={() => setRadius(km)} />
          ))}
        </View>
        <AppText variant="titleMd">{t('market.pickCityTitle')}</AppText>
        <AppText variant="bodySm" style={styles.muted}>
          {t('market.locationPermissionBody')}
        </AppText>
        <Button
          variant="secondary"
          label={t('market.useMyLocation')}
          icon={<PinIcon size={16} color={colors.accent.emerald} />}
          onPress={() => void locate(true).then((ok) => ok && setPlaceSheet(false))}
        />
        <View style={styles.wrapRow}>
          {PICKABLE_CITIES.map((c) => (
            <Chip
              key={c.id}
              label={language === 'he' ? c.he : c.en}
              active={place.source === 'city' && place.city.id === c.id}
              onPress={() => {
                pickCity(c.id);
                setPlaceSheet(false);
              }}
            />
          ))}
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  searchRow: { flexDirection: 'row', gap: spacing[2] },
  search: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    height: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    backgroundColor: colors.bg.surface1,
  },
  searchInput: {
    flex: 1,
    color: colors.text.primary,
    fontSize: 15,
    paddingVertical: 0,
  },
  locPill: {
    maxWidth: 170,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    height: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    backgroundColor: colors.bg.surface1,
  },
  pair: { flexDirection: 'row', gap: layout.feedGap },
  divider: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginVertical: spacing[2],
  },
  rule: {
    flex: 1,
    height: metrics.hairline,
    backgroundColor: colors.border.divider,
  },
  empty: { alignItems: 'center', gap: spacing[2], marginTop: spacing[8] },
  muted: { color: colors.text.muted },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
