/**
 * Screen 4b — Listing Detail: photo carousel, price vs Tagit fair-value bar, LIVE-VERIFIED, seller
 * card, Clone Check (high-clone items), Safe Deal sheet, ••• Report / Block (Guideline 1.2), sticky
 * WhatsApp (reveal_seller_phone → wa.me, amber safety banner) + Message in Tagit (text-only chat).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { REPORT_CATEGORIES, type ReportCategory } from '@tagit/shared/schemas';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, FlatList, Linking, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { withMarketGate } from '@/features/market/MarketGate';
import { AppText } from '@/components/AppText';
import { BackIcon, BanIcon, ChatIcon, ChevronIcon, FlagIcon, MoreIcon, PinIcon, ShieldIcon, WhatsAppIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { Sheet } from '@/components/ui/Sheet';
import { blockUser, fetchListing, openThread, reportListing, revealPhone, sellerCard } from '@/features/market/api';
import { AmberBanner, Avatar, DealTag, InlineStatus, StudioPhoto } from '@/features/market/components';
import { useMarketPlace } from '@/features/market/location';
import { useNow } from '@/features/market/useNow';
import { barPosition, fairLabel, pctVsFair, timeAgo, waLink } from '@/features/market/marketLogic';
import { ApiError } from '@/lib/api';
import { useLocale } from '@/lib/locale';
import { inputAlign, isolateAuto, mirrorIfRTL } from '@/lib/rtl';
import { colors, layout, metrics, radii, spacing } from '@/lib/theme';

const SAFE_TIPS = ['faceToFace', 'screenshot', 'links', 'overpay', 'serial', 'personalInfo'] as const;

function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { isRTL, language } = useLocale();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const place = useMarketPlace();
  const now = useNow();
  const qc = useQueryClient();
  const [photo, setPhoto] = useState(0);
  const [menu, setMenu] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState<ReportCategory | null>(null);
  const [note, setNote] = useState('');
  const [safeDeal, setSafeDeal] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [waBanner, setWaBanner] = useState(false);
  const [busy, setBusy] = useState<null | 'wa' | 'chat' | 'report'>(null);

  const listing = useQuery({
    queryKey: ['listing', id],
    queryFn: () => fetchListing(id, { lat: place.lat, lng: place.lng }),
  });
  const l = listing.data;
  const seller = useQuery({
    queryKey: ['seller', l?.sellerId],
    queryFn: () => sellerCard(l!.sellerId),
    enabled: !!l && !l.mine,
  });

  if (listing.isLoading) return <ActivityIndicator style={styles.center} color={colors.text.muted} />;
  if (!l) {
    return (
      <View style={[styles.root, styles.center, { gap: spacing[3] }]}>
        <AppText variant="titleMd">{t('listing.unavailable')}</AppText>
        <Button variant="secondary" label={t('common.back', { defaultValue: '←' })} onPress={() => router.back()} />
      </View>
    );
  }

  const pct = pctVsFair(l.askingPrice, l.snap.median);
  const fl = fairLabel(pct);
  const ago = timeAgo(l.createdAt, now);
  const hasWa = !!seller.data?.hasWhatsapp;
  const active = l.status === 'active';

  const onWhatsApp = async () => {
    setWaBanner(true);
    setBusy('wa');
    try {
      const phone = await revealPhone(l.id);
      if (!phone) return Alert.alert(t('listing.waUnavailable'));
      await Linking.openURL(waLink(phone, t('listing.waPrefill', { title: l.title })));
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      Alert.alert(msg.includes('rate_limited') ? t('listing.phoneLimit') : msg.includes('blocked') ? t('chat.blocked') : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  const onChat = async () => {
    setBusy('chat');
    try {
      const threadId = await openThread(l.id, l.sellerId);
      router.push({ pathname: '/chat/[threadId]', params: { threadId } });
    } catch {
      Alert.alert(t('chat.blocked'));
    } finally {
      setBusy(null);
    }
  };

  const onBlock = () => {
    setMenu(false);
    Alert.alert(t('listing.block'), t('listing.blockConfirm'), [
      { text: t('listing.cancel'), style: 'cancel' },
      {
        text: t('listing.blockAction'),
        style: 'destructive',
        onPress: async () => {
          await blockUser(l.sellerId).catch(() => undefined);
          await qc.invalidateQueries({ queryKey: ['market-feed'] });
          Alert.alert(t('listing.blocked'));
          router.back();
        },
      },
    ]);
  };

  const onReport = async () => {
    if (!reason) return;
    setBusy('report');
    try {
      await reportListing(l.id, reason, note);
      setReportOpen(false);
      Alert.alert(t('report.thanks'));
    } catch (e) {
      Alert.alert(e instanceof ApiError && e.code === 'RATE_LIMITED' ? t('errors.rateLimited') : t('errors.generic'));
    } finally {
      setBusy(null);
    }
  };

  const showCta = !l.mine && active;
  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{
          paddingBottom: showCta ? 190 + insets.bottom : spacing[8],
        }}
      >
        <View>
          <FlatList
            data={l.photoUrls}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(u) => u}
            onMomentumScrollEnd={(e) => setPhoto(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item }) => (
              <StudioPhoto
                uri={item}
                style={{
                  width,
                  height: width,
                  borderRadius: 0,
                  borderWidth: 0,
                }}
              />
            )}
          />
          <View style={[styles.topBar, { top: insets.top + spacing[2] }]}>
            <Pressable style={styles.roundBtn} onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="back">
              <View style={mirrorIfRTL(isRTL)}>
                <BackIcon size={20} color={colors.text.primary} />
              </View>
            </Pressable>
            {!l.mine ? (
              <Pressable style={styles.roundBtn} onPress={() => setMenu(true)} accessibilityRole="button" accessibilityLabel={t('listing.more')}>
                <MoreIcon size={22} color={colors.text.primary} />
              </Pressable>
            ) : null}
          </View>
          {l.photoUrls.length > 1 ? (
            <View style={styles.dots}>
              {l.photoUrls.map((u, i) => (
                <View
                  key={u}
                  style={[
                    styles.dotI,
                    i === photo && {
                      backgroundColor: colors.text.primary,
                      width: 14,
                    },
                  ]}
                />
              ))}
            </View>
          ) : null}
        </View>

        <View style={styles.body}>
          <View style={styles.priceRow}>
            <View style={{ flex: 1, gap: spacing[1] }}>
              <Money value={l.askingPrice} currency={l.currency} size={32} hero />
              <AppText variant="titleMd" style={{ fontSize: 20, lineHeight: 26 }}>
                {l.title}
              </AppText>
            </View>
            <DealTag badge={l.liveVerified ? l.badge : 'none'} />
          </View>
          <View style={styles.meta}>
            <PinIcon size={13} color={colors.text.muted} />
            <AppText variant="bodySm" style={styles.muted}>
              {[isolateAuto(l.city), l.mine ? null : isolateAuto(t('listing.kmAway', { km: l.distanceKm < 1 ? '<1' : Math.round(l.distanceKm) })), isolateAuto(t(ago.key, { count: ago.count }))].filter(Boolean).join(' · ')}
            </AppText>
          </View>
          {l.liveVerified ? <InlineStatus label={t('listing.liveVerified')} /> : null}
          {!active ? <AmberBanner text={t(l.status === 'sold' ? 'listing.sold' : 'listing.unavailable')} /> : null}

          {l.snap.median > 0 ? (
            <View style={styles.card} accessibilityLabel={t('listing.priceVs')}>
              <View style={styles.between}>
                <AppText
                  variant="titleItem"
                  style={{
                    color: fl.key === 'listing.belowMarket' ? colors.accent.emerald : colors.text.primary,
                  }}
                >
                  {t(fl.key, { pct: fl.pct })}
                </AppText>
                <View style={styles.inlineRow}>
                  <AppText variant="bodySm" style={styles.muted}>
                    {t('listing.fairValue')}
                  </AppText>
                  <Money value={l.snap.median} currency={l.currency} size={13} color={colors.text.secondary} />
                </View>
              </View>
              <View style={[styles.track, { direction: 'ltr' }]}>
                <View style={[styles.fairMk, { start: `${barPosition(l.snap.median, l.snap.median)}%` }]} />
                <View style={[styles.mk, { start: `${barPosition(l.askingPrice, l.snap.median)}%` }]} />
              </View>
              <View style={[styles.between, { direction: 'ltr' }]}>
                <Money value={l.snap.p25} currency={l.currency} size={12} color={colors.text.muted} />
                <AppText variant="bodySm" style={styles.muted}>
                  {t('listing.thisListing')}
                </AppText>
                <Money value={l.snap.p75} currency={l.currency} size={12} color={colors.text.muted} />
              </View>
            </View>
          ) : null}

          {!l.mine ? (
            <View style={styles.card}>
              <View style={styles.inlineRow}>
                <Avatar name={seller.data?.displayName} />
                <View style={{ flex: 1 }}>
                  <AppText variant="titleItem">{seller.data?.displayName ?? t('listing.seller')}</AppText>
                  <AppText variant="bodySm" style={styles.muted}>
                    {t('listing.seller')}
                    {seller.data?.memberSince
                      ? ` · ${t('listing.memberSince', { date: new Date(seller.data.memberSince).toLocaleDateString(language === 'he' ? 'he-IL' : 'en-GB', { month: 'short', year: 'numeric' }) })}`
                      : ''}
                  </AppText>
                </View>
                <InlineStatus label={t('chat.verified')} />
              </View>
            </View>
          ) : null}

          <View style={{ gap: spacing[1] }}>
            <AppText variant="titleItem">{t('listing.description')}</AppText>
            <AppText variant="bodyMd" style={{ color: colors.text.secondary }}>
              {l.description}
            </AppText>
          </View>

          {l.highClone ? (
            <Pressable style={styles.clone} onPress={() => setCloneOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: cloneOpen }}>
              <View style={styles.inlineRow}>
                <ShieldIcon size={15} color={colors.semantic.sky} />
                <AppText variant="bodySm" style={{ flex: 1, color: colors.semantic.sky }}>
                  {t('listing.cloneCheckTitle')}
                </AppText>
                <View style={[{ transform: [{ rotate: cloneOpen ? '90deg' : '0deg' }] }, mirrorIfRTL(isRTL)]}>
                  <ChevronIcon size={14} color={colors.semantic.sky} />
                </View>
              </View>
              {cloneOpen ? (
                <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
                  {t('listing.cloneCheckBody')}
                </AppText>
              ) : null}
            </Pressable>
          ) : null}

          {!l.mine ? (
            <Pressable style={[styles.card, styles.inlineRow]} onPress={() => setSafeDeal(true)} accessibilityRole="button">
              <ShieldIcon size={18} color={colors.accent.emerald} />
              <AppText variant="titleItem" style={{ flex: 1 }}>
                {t('listing.safeDeal')}
              </AppText>
              <View style={mirrorIfRTL(isRTL)}>
                <ChevronIcon size={16} color={colors.text.muted} />
              </View>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>

      {showCta ? (
        <View style={[styles.sticky, { paddingBottom: insets.bottom + spacing[3] }]}>
          {waBanner ? <AmberBanner text={t('listing.waSafetyBanner')} onDismiss={() => setWaBanner(false)} /> : null}
          {hasWa ? (
            <>
              <Button
                label={t('listing.chatOnWhatsApp')}
                icon={<WhatsAppIcon size={20} color={colors.text.onEmerald} />}
                loading={busy === 'wa'}
                onPress={() => void onWhatsApp()}
              />
              <Button
                variant="secondary"
                label={t('listing.messageInTagit')}
                icon={<ChatIcon size={20} color={colors.text.primary} />}
                loading={busy === 'chat'}
                onPress={() => void onChat()}
              />
            </>
          ) : (
            <Button label={t('listing.messageInTagit')} icon={<ChatIcon size={20} color={colors.text.onEmerald} />} loading={busy === 'chat'} onPress={() => void onChat()} />
          )}
        </View>
      ) : null}

      <Sheet visible={menu} onClose={() => setMenu(false)}>
        <Pressable
          style={styles.menuItem}
          onPress={() => {
            setMenu(false);
            setReportOpen(true);
          }}
          accessibilityRole="button"
        >
          <FlagIcon size={20} color={colors.semantic.coral} />
          <AppText variant="titleItem" style={{ color: colors.semantic.coral }}>
            {t('listing.report')}
          </AppText>
        </Pressable>
        <Pressable style={styles.menuItem} onPress={onBlock} accessibilityRole="button">
          <BanIcon size={20} color={colors.semantic.coral} />
          <AppText variant="titleItem" style={{ color: colors.semantic.coral }}>
            {t('listing.block')}
          </AppText>
        </Pressable>
        <Button variant="ghost" label={t('listing.cancel')} onPress={() => setMenu(false)} />
      </Sheet>

      <Sheet visible={reportOpen} onClose={() => setReportOpen(false)}>
        <AppText variant="titleMd">{t('report.title')}</AppText>
        <AppText variant="bodySm" style={styles.muted}>
          {t('report.reasonTitle')}
        </AppText>
        <View style={{ gap: spacing[2] }}>
          {REPORT_CATEGORIES.map((c) => (
            <Pressable
              key={c}
              onPress={() => setReason(c)}
              accessibilityRole="radio"
              accessibilityState={{ checked: reason === c }}
              style={[styles.option, reason === c && styles.optionOn]}
            >
              <AppText variant="bodyMd">{t(`report.reasons.${c}`)}</AppText>
            </Pressable>
          ))}
        </View>
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder={t('report.notePlaceholder')}
          placeholderTextColor={colors.text.muted}
          maxLength={500}
          multiline
          style={[styles.input, inputAlign(isRTL)]}
        />
        <Button label={t('report.submit')} disabled={!reason} loading={busy === 'report'} onPress={() => void onReport()} />
      </Sheet>

      <Sheet visible={safeDeal} onClose={() => setSafeDeal(false)}>
        <View style={styles.inlineRow}>
          <ShieldIcon size={20} color={colors.accent.emerald} />
          <AppText variant="titleMd">{t('safeDeal.title')}</AppText>
        </View>
        {SAFE_TIPS.map((k, i) => (
          <View key={k} style={styles.tip}>
            <AppText variant="titleItem" style={{ color: colors.accent.emerald, width: 20 }}>
              {i + 1}
            </AppText>
            <AppText variant="bodyMd" style={{ flex: 1, color: colors.text.secondary }}>
              {t(`safeDeal.tips.${k}`)}
            </AppText>
          </View>
        ))}
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.canvas,
  },
  topBar: {
    position: 'absolute',
    start: layout.screenPadding,
    end: layout.screenPadding,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  roundBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bg.cameraScrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dots: {
    position: 'absolute',
    bottom: spacing[3],
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  dotI: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  body: { padding: layout.screenPadding, gap: layout.sectionGap },
  priceRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    marginTop: -spacing[2],
  },
  muted: { color: colors.text.muted },
  card: {
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    padding: layout.cardPadding,
    gap: spacing[3],
  },
  between: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  track: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.bg.surface2,
    marginVertical: spacing[1],
  },
  fairMk: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 14,
    marginStart: -1,
    backgroundColor: colors.text.secondary,
  },
  mk: {
    position: 'absolute',
    top: -3,
    width: 12,
    height: 12,
    marginStart: -6,
    borderRadius: 6,
    backgroundColor: colors.accent.emerald,
    borderWidth: 2,
    borderColor: colors.bg.surface1,
  },
  clone: {
    gap: spacing[2],
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.semantic.skySoft,
  },
  sticky: {
    position: 'absolute',
    bottom: 0,
    start: 0,
    end: 0,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[3],
    gap: spacing[2],
    backgroundColor: colors.bg.canvas,
    borderTopWidth: metrics.hairline,
    borderTopColor: colors.border.divider,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[3],
  },
  option: {
    minHeight: metrics.optionRowMin,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
  },
  optionOn: {
    borderColor: colors.border.emeraldSelected,
    backgroundColor: colors.accent.emeraldSoft,
  },
  input: {
    minHeight: 80,
    color: colors.text.primary,
    fontSize: 15,
    padding: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    textAlignVertical: 'top',
  },
  tip: { flexDirection: 'row', gap: spacing[2] },
});

export default withMarketGate(ListingDetailScreen);
