/**
 * Screen 3 — Result hero (spec §4.5 / prototype resultScreen): estimated resale value with the
 * 3-tier strip (Quick Sale / Fair Price / Top Dollar), "Adjusted for", demand + best place,
 * proof/confidence row, Post to Market (PublishSheet → listing-publish), Save, Smart Listing Packs,
 * comps carousel, quick specs, and the guest "keep this scan" card.
 */
import type { TierKey } from '@tagit/shared/pricing';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { AlertIcon, BackIcon, BookmarkIcon, LockIcon, TagIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { PublishSheet } from '@/features/market/PublishSheet';
import { ListingPackSheet, type PackPlatform } from '@/features/scan/ListingPackSheet';
import { formatMoney } from '@/features/scan/scanLogic';
import { saveScan, useScanSession } from '@/features/scan/session';
import { currentSession } from '@/lib/auth';
import { marketRoutesEnabled, useMarketMode } from '@/lib/flags';
import { getSupabase } from '@/lib/supabase';
import { useLocale } from '@/lib/locale';
import { colors, extraColors, extraRadii, layout, metrics, radii, spacing } from '@/lib/theme';

const TIERS: TierKey[] = ['quickSale', 'fairPrice', 'topDollar'];

export function demandKey(score: number): 'result.demandVeryHigh' | 'result.demandHigh' | 'result.demandMedium' | 'result.demandLow' {
  if (score >= 85) return 'result.demandVeryHigh';
  if (score >= 70) return 'result.demandHigh';
  if (score >= 50) return 'result.demandMedium';
  return 'result.demandLow';
}

function daysAgo(iso: string): number {
  return Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 86_400_000));
}

export default function ResultScreen() {
  const { t } = useTranslation();
  const { language, isRTL } = useLocale();
  const insets = useSafeAreaInsets();
  const s = useScanSession();
  const [tier, setTier] = useState<TierKey>('fairPrice');
  const [pack, setPack] = useState<PackPlatform | null>(null);
  const [guest, setGuest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const marketMode = useMarketMode();
  const marketLive = marketRoutesEnabled(marketMode);

  useEffect(() => {
    void currentSession().then((x) => setGuest(!!x?.user.is_anonymous));
    // Hide the guest card as soon as the user links Apple/Google/email.
    const { data } = getSupabase().auth.onAuthStateChange((_e, session) => setGuest(!!session?.user.is_anonymous));
    return () => data.subscription.unsubscribe();
  }, []);

  const v = s.valuate;
  const item = s.valuate?.item ?? s.identify?.item;
  if (!v || !item) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + spacing[6], alignItems: 'center' }]}>
        <Button label={t('common.back')} onPress={() => router.back()} />
      </View>
    );
  }

  const val = v.valuation;
  const cur = val.currency;
  const noData = val.status === 'insufficient_comps';
  const price = val[tier];
  const photos = (['front', 'detail', 'label'] as const).map((k) => s.photos[k]?.uri).filter((u): u is string => !!u);
  // Listing packs share only the metadata-free upload copies (never the original camera file).
  const cleanPhotos = (['front', 'detail', 'label'] as const).map((k) => s.photos[k]?.cleanUri).filter((u): u is string => !!u);
  const usedPhotos = v.marketBlocked ? cleanPhotos.slice(0, 1) : cleanPhotos;
  const conditionText = t(`result.conditions.${val.effectiveCondition}`);
  const flags = s.identify?.flags;
  const proof = val.proof === 'sold' ? t('result.confidence.sold', { count: val.n }) : val.proof === 'active' ? t('result.confidence.active') : t(val.n === 0 && val.newPrices ? 'result.confidence.newPrice' : 'result.confidence.limited');
  const lit = val.proof === 'sold' ? Math.max(1, Math.round(val.demandScore / 20)) : 0;
  // Market off (States A/B): the Smart Listing Pack is the primary path; Israel → Yad2 first, US → Facebook.
  const firstPack: PackPlatform = v.region === 'US' ? 'facebook' : 'yad2';

  async function save() {
    setSaving(true);
    try {
      await saveScan();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert(t('errors.generic'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + spacing[2],
          paddingBottom: insets.bottom + spacing[7],
        }}
      >
        <View style={styles.topBar}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => router.back()} style={styles.iconBtn}>
            <View style={isRTL ? { transform: [{ scaleX: -1 }] } : undefined}>
              <BackIcon size={20} color={colors.text.primary} />
            </View>
          </Pressable>
          <AppText variant="titleItem">{t('result.title')}</AppText>
          <View style={styles.quotaMini}>
            <AppText variant="tagMicro">{t(`scan.quotaSource.${v.quota.source}`)}</AppText>
          </View>
        </View>

        <View style={styles.itemRow}>
          <View style={styles.thumb}>{photos[0] ? <Image source={{ uri: photos[0] }} style={StyleSheet.absoluteFill} /> : null}</View>
          <View style={{ flex: 1 }}>
            <AppText variant="titleLg" numberOfLines={2} testID="result-title">
              {item.title[language]}
            </AppText>
            <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
              {`${t(`categories.${item.category}`)} · ${conditionText} · ${t('result.photoCount', { count: v.marketBlocked ? 1 : photos.length })}`}
            </AppText>
          </View>
        </View>

        <View style={styles.hero}>
          <AppText variant="labelCaps">{t('result.estimatedResaleValue')}</AppText>
          {noData ? (
            // No used-market prices found: never show ₪0 as a value (§7.4 step 8).
            <View style={styles.noData} testID="result-no-data">
              <AlertIcon size={18} color={colors.semantic.amber} />
              <AppText variant="bodySm" style={{ flex: 1 }}>
                {t('result.noData')}
              </AppText>
            </View>
          ) : (
            <>
              <View testID="hero-price">
                <Money value={price} currency={cur} size={46} hero />
              </View>
              <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
                {`${t(`result.tiers.${tier}`)} · ${t('result.timeToSell', { range: t(`result.eta.${tier}`) })}`}
              </AppText>
            </>
          )}
          {v.adjustedFor[language].length ? (
            <AppText variant="bodySm" style={{ color: colors.text.muted }}>
              {t('result.adjustedFor', {
                answers: v.adjustedFor[language].join(' · '),
              })}
            </AppText>
          ) : null}

          <View style={[styles.tierSeg, noData && { display: 'none' }]} accessibilityRole="tablist">
            {TIERS.map((k) => {
              const on = tier === k;
              return (
                <Pressable
                  key={k}
                  testID={`tier-${k}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setTier(k);
                  }}
                  style={[styles.tierCol, on && styles.tierOn]}
                >
                  <AppText
                    variant="bodySm"
                    style={{
                      color: on ? colors.text.primary : colors.text.secondary,
                      fontSize: 12,
                    }}
                  >
                    {t(`result.tiers.${k}`)}
                  </AppText>
                  <Money value={val[k]} currency={cur} size={16} color={on ? colors.text.primary : extraColors.tierPriceIdle} />
                  <AppText variant="bodySm" style={{ color: colors.text.muted, fontSize: 11 }}>
                    {t(`result.eta.${k}`)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.microRow}>
            <View style={styles.micro}>
              <AppText variant="labelCaps">{t('result.demand')}</AppText>
              <AppText variant="bodySm">{val.proof === 'sold' ? t(demandKey(val.demandScore), { score: val.demandScore }) : t('result.demandUnknown')}</AppText>
              <View style={styles.sig}>
                {[5, 7, 9, 11, 14].map((h, i) => (
                  <View key={h} style={[styles.sigBar, { height: h }, i < lit && { backgroundColor: colors.accent.emerald }]} />
                ))}
              </View>
            </View>
            <View style={styles.micro}>
              <AppText variant="labelCaps">{t('result.bestPlace')}</AppText>
              <AppText variant="bodySm" testID="best-place">
                {marketLive ? t('result.bestPlaceValue') : t(v.region === 'US' ? 'result.bestPlaceUs' : 'result.bestPlaceIl')}
              </AppText>
              <AppText variant="bodySm" style={{ color: colors.text.muted, fontSize: 11 }}>
                {marketLive ? t('result.bestPlaceAlt') : t('result.bestPlacePackAlt')}
              </AppText>
            </View>
          </View>

          <View style={styles.confRow}>
            <View style={[styles.pill, val.proof === 'sold' ? styles.pillEm : styles.pillSlate]}>
              <AppText
                variant="bodySm"
                style={{
                  fontSize: 12,
                  color: val.proof === 'sold' ? colors.accent.emerald : colors.text.secondary,
                }}
              >
                {proof}
              </AppText>
            </View>
            {/* Full-tier scans already include every sold source we have (paid sold comps are optional), so the upsell is free-tier only. */}
            {val.proof !== 'sold' && v.quota.tier !== 'full' ? (
              <Pressable onPress={() => Alert.alert(t('paywall.headline'))} style={[styles.pill, styles.pillUnlock]}>
                <LockIcon size={13} color={colors.accent.emerald} />
                <AppText variant="bodySm" style={{ fontSize: 12, color: colors.accent.emerald }}>
                  {t('result.unlockSoldProofShort')}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        </View>

        {[
          flags?.stockPhoto ? t('result.stockPhoto') : null,
          marketLive && v.marketBlocked ? t('result.photosMismatch') : null,
          val.flags.emptyBox ? t('result.emptyBox') : null,
          val.flags.bundle ? t('result.bundleDetected') : null,
          val.flags.limitedData ? t('result.limitedData') : null,
        ]
          .filter((x): x is string => !!x)
          .map((msg) => (
            <View key={msg} style={styles.notice} testID="result-notice">
              <AlertIcon size={16} color={colors.semantic.amber} />
              <AppText variant="bodySm" style={{ flex: 1 }}>
                {msg}
              </AppText>
            </View>
          ))}

        <View style={styles.cta}>
          {marketLive ? (
            <Button
              testID="post-market"
              icon={<TagIcon size={19} color={colors.text.onEmerald} />}
              label={t('result.postToMarket')}
              disabled={v.marketBlocked}
              onPress={() => setPublishing(true)}
            />
          ) : (
            <Button testID="create-pack" icon={<TagIcon size={19} color={colors.text.onEmerald} />} label={t('result.createListingPack')} onPress={() => setPack(firstPack)} />
          )}
          {marketMode === 'waitlist' ? (
            <AppText variant="bodySm" style={styles.soonNote} testID="market-soon-note">
              {t('result.marketSoonNote')}
            </AppText>
          ) : null}
          <View style={styles.ctaRow}>
            <View style={{ flex: 1 }}>
              <Button
                testID="save-scan"
                variant="secondary"
                icon={<BookmarkIcon size={16} color={colors.text.primary} />}
                label={s.saved ? t('result.savedToMyStuff') : t('result.save')}
                disabled={s.saved}
                loading={saving}
                onPress={() => void save()}
              />
            </View>
            {marketLive ? (
              <View style={{ flex: 1 }}>
                <Button variant="secondary" label={t('result.listingPacks')} onPress={() => setPack('yad2')} />
              </View>
            ) : null}
          </View>
        </View>

        {guest ? (
          <View style={styles.guestCard} testID="guest-card">
            <AppText variant="titleItem">{t('result.guestPromptTitle')}</AppText>
            <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
              {t('result.guestPromptBody')}
            </AppText>
            <Button variant="secondary" label={t('auth.title')} onPress={() => router.push('/auth')} />
          </View>
        ) : null}

        <View style={styles.secH}>
          <AppText variant="titleMd">{t('result.proofAndComps')}</AppText>
          <AppText variant="bodySm" style={{ color: colors.text.muted }}>
            {v.comps.length}
          </AppText>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hscroll}>
          {v.comps.map((c, i) => (
            <View key={`${c.title}-${i}`} style={styles.comp} testID="comp-card">
              <View style={[styles.src, c.kind === 'active_used' ? styles.srcAsk : styles.srcSold]}>
                <AppText
                  variant="tagMicro"
                  style={{
                    color: c.kind === 'active_used' ? colors.text.secondary : colors.accent.emerald,
                  }}
                >
                  {c.kind === 'active_used' ? t('result.compActive') : t('result.compSold')}
                </AppText>
              </View>
              <AppText variant="bodySm" numberOfLines={2}>
                {c.title}
              </AppText>
              <Money value={c.price} currency={c.currency} size={16} />
              <AppText variant="bodySm" style={{ color: colors.text.muted, fontSize: 11 }}>
                {t('result.daysAgo', { count: daysAgo(c.observedAt) })}
              </AppText>
            </View>
          ))}
        </ScrollView>

        <View style={styles.secH}>
          <AppText variant="titleMd">{t('result.quickSpecs')}</AppText>
        </View>
        <View style={styles.specs}>
          {[
            [t('result.specBrand'), item.brand ?? '—'],
            [t('result.specModel'), [item.model, item.variant].filter(Boolean).join(' ') || '—'],
            [t('result.specCategory'), t(`categories.${item.category}`)],
            [t('result.specCondition'), conditionText],
          ].map(([k, value]) => (
            <View key={k} style={styles.spec}>
              <AppText variant="labelCaps">{k}</AppText>
              <AppText variant="bodyMd">{value}</AppText>
            </View>
          ))}
        </View>

        <View style={[styles.secH, { flexDirection: 'column', alignItems: 'flex-start' }]}>
          <AppText variant="titleMd">{t('result.packsTitle')}</AppText>
          <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
            {t('result.packsSub')}
          </AppText>
        </View>
        <View style={styles.packRow}>
          {(['yad2', 'facebook', 'ebay'] as const).map((p) => (
            <Pressable key={p} testID={`pack-${p}`} accessibilityRole="button" onPress={() => setPack(p)} style={styles.pack}>
              <AppText variant="titleItem">{t(`listingPack.${p}`)}</AppText>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {publishing && marketLive ? (
        <PublishSheet
          visible
          onClose={() => setPublishing(false)}
          scanId={v.scanId}
          title={language === 'he' ? v.listingCopy.yad2_title_he : v.listingCopy.fb_title}
          description={language === 'he' ? v.listingCopy.yad2_desc_he : v.listingCopy.ebay_desc_en}
          price={price}
          currencySymbol={cur === 'ILS' ? '₪' : '$'}
        />
      ) : null}
      <ListingPackSheet
        platform={pack}
        copy={v.listingCopy}
        price={formatMoney(val.fairPrice, cur)}
        photoUris={usedPhotos}
        onClose={() => setPack(null)}
        onPlatformChange={marketLive ? undefined : setPack}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.screenPadding,
    height: 48,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  quotaMini: {
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    borderRadius: radii.microTag,
    paddingHorizontal: spacing[2],
    paddingVertical: 4,
  },
  itemRow: {
    flexDirection: 'row',
    gap: spacing[3],
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    marginTop: spacing[2],
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: extraRadii.frame,
    backgroundColor: colors.bg.frame,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    overflow: 'hidden',
  },
  hero: {
    margin: layout.screenPadding,
    padding: layout.cardPadding,
    gap: spacing[2],
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  noData: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
  },
  tierSeg: {
    flexDirection: 'row',
    marginTop: spacing[2],
    borderTopWidth: metrics.hairline,
    borderColor: colors.border.divider,
  },
  tierCol: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: spacing[3],
    borderBottomWidth: metrics.tierUnderline,
    borderColor: 'transparent',
  },
  tierOn: { borderColor: colors.accent.emerald },
  microRow: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[2] },
  micro: {
    flex: 1,
    gap: 3,
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.bg.surface2,
  },
  sig: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, marginTop: 2 },
  sigBar: {
    width: 4,
    borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  confRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginTop: spacing[1],
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: spacing[2],
    borderRadius: extraRadii.stepChip,
    borderWidth: metrics.hairline,
  },
  pillEm: {
    borderColor: extraColors.greatDealBorder,
    backgroundColor: colors.accent.emeraldSoft,
  },
  pillSlate: { borderColor: colors.border.hairlineStrong },
  pillUnlock: { borderColor: extraColors.greatDealBorder },
  notice: {
    flexDirection: 'row',
    gap: spacing[2],
    alignItems: 'center',
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing[2],
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.semantic.amberSoft,
    borderWidth: metrics.hairline,
    borderColor: colors.semantic.amberBorder,
  },
  cta: { paddingHorizontal: layout.screenPadding, gap: spacing[2] },
  soonNote: { color: colors.text.muted, textAlign: 'center', fontSize: 12 },
  ctaRow: { flexDirection: 'row', gap: spacing[2] },
  guestCard: {
    margin: layout.screenPadding,
    padding: layout.cardPadding,
    gap: spacing[2],
    borderRadius: radii.card,
    backgroundColor: colors.bg.surface1,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  secH: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    marginTop: spacing[6],
    marginBottom: spacing[3],
  },
  hscroll: { paddingHorizontal: layout.screenPadding, gap: spacing[2] + 2 },
  comp: {
    width: metrics.compCardWidth,
    gap: 4,
    padding: spacing[3],
    borderRadius: radii.feedCard,
    backgroundColor: extraColors.compCard,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  src: {
    alignSelf: 'flex-start',
    height: metrics.microTagHeight,
    justifyContent: 'center',
    paddingHorizontal: 6,
    borderRadius: radii.microTag,
    borderWidth: metrics.hairline,
  },
  srcSold: { borderColor: extraColors.greatDealBorder },
  srcAsk: { borderColor: extraColors.fairBorder },
  specs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: layout.screenPadding,
    gap: spacing[2],
  },
  spec: {
    width: '48%',
    flexGrow: 1,
    gap: 2,
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.bg.surface1,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  packRow: {
    flexDirection: 'row',
    gap: spacing[2],
    paddingHorizontal: layout.screenPadding,
  },
  pack: {
    flex: 1,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
    backgroundColor: colors.bg.surface1,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
});
