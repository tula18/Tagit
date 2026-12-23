/**
 * Price Check (no photo, $0 image tokens) — one component used two ways:
 *   • its own tab in State A (ENABLE_MARKET=false, WAITLIST=false), via app/(tabs)/price.tsx;
 *   • the [Camera | Price Check] segment at the top of the Scan screen in States B and C.
 * Search (instant item_cache autocomplete + free text) → 3-tap condition → optional asking price →
 * Quick Sale / Fair Price / Top Dollar + Demand → Deal Verdict + copyable negotiation message.
 * Condition chips and the asking price re-render on device (all 3 conditions come back at once).
 */
import { CONDITION_LABEL, negotiationMessage, PRICE_CHECK_CONDITIONS } from '@tagit/shared/priceCheck';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { AlertIcon, CloseIcon, CopyIcon, SearchIcon, TagIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { useBilling } from '@/features/billing/api';
import { openPaywall } from '@/features/billing/paywallStore';
import { ApiError } from '@/lib/api';
import { useLocale } from '@/lib/locale';
import { formatMoney, formatMoneyRange, inputAlign, ltrInput } from '@/lib/rtl';
import { colors, extraColors, extraRadii, layout, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';

import {
  type DealVerdict,
  liveVerdict,
  type PriceCheckCondition,
  type PriceCheckResponse,
  type PriceCheckSuggestion,
  type PriceCheckUsage,
  runPriceCheck,
  useSuggestions,
} from './api';

const TIERS = ['quickSale', 'fairPrice', 'topDollar'] as const;
const SYMBOL = { ILS: '₪', USD: '$' } as const;

type Picked = { key: string; title: string } | null;

export function PriceCheckPanel({ testID = 'price-check' }: { testID?: string }) {
  const { t } = useTranslation();
  const { language, isRTL } = useLocale();
  const billing = useBilling();

  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Picked>(null);
  const [focused, setFocused] = useState(false);
  const [condition, setCondition] = useState<PriceCheckCondition>('good');
  const [asking, setAsking] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PriceCheckResponse | null>(null);
  const [usage, setUsage] = useState<PriceCheckUsage | null>(null);
  const [limitHit, setLimitHit] = useState(false);
  const [msgLang, setMsgLang] = useState<'en' | 'he'>(language === 'he' ? 'he' : 'en');

  const suggestions = useSuggestions(query, focused && !picked);
  const list = (suggestions.data ?? []).slice(0, 6);
  const showList = focused && !picked && query.trim().length >= 2;
  const exactInList = list.some((s) => s.title.trim().toLowerCase() === query.trim().toLowerCase());

  const currency = result?.currency ?? (billing.data?.region === 'US' ? 'USD' : 'ILS');
  const val = result?.valuations[condition];
  const verdict = useMemo(() => liveVerdict(val, asking), [val, asking]);
  const canCheck = (!!picked || query.trim().length >= 2) && !busy;

  function pick(s: PriceCheckSuggestion) {
    void Haptics.selectionAsync();
    setPicked({ key: s.key, title: s.title });
    setQuery(s.title);
    setResult(null);
    Keyboard.dismiss();
  }

  function onChangeQuery(v: string) {
    setQuery(v);
    if (picked) setPicked(null);
    setResult(null);
  }

  async function check() {
    Keyboard.dismiss();
    setFocused(false);
    setBusy(true);
    setLimitHit(false);
    const askingNum = Number(asking.replace(/[^\d.]/g, '')) || null;
    try {
      const r = await runPriceCheck(picked ? { key: picked.key, condition, asking_price: askingNum } : { query: query.trim(), condition, asking_price: askingNum });
      setResult(r);
      setUsage(r.usage);
      if (r.item.source === 'catalog' && !picked) setPicked({ key: r.item.key, title: r.item.title });
      getProviders().telemetry.track('price_check_viewed', { source: r.item.source, status: r.valuations[condition].status });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PRICE_CHECK_LIMIT') {
        setLimitHit(true);
        if (e.details.usage) setUsage(e.details.usage as PriceCheckUsage);
        openPaywall('price_check_limit');
      } else if (e instanceof ApiError && e.code === 'RATE_LIMITED') {
        Alert.alert(t('priceCheck.rateLimited'));
      } else {
        Alert.alert(t('priceCheck.failed'), e instanceof Error ? e.message : String(e));
      }
    } finally {
      setBusy(false);
    }
  }

  async function copyMessage(v: DealVerdict) {
    if (!result || !val) return;
    const text = negotiationMessage({ verdict: v, tiers: val, itemName: result.item.title, condition }, msgLang);
    await Clipboard.setStringAsync(text);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    getProviders().telemetry.track('price_check_message_copied', { verdict: v.kind, lang: msgLang });
    Alert.alert(t('priceCheck.copied'), t('priceCheck.copiedBody'));
  }

  return (
    <View style={styles.wrap} testID={testID}>
      {/* ── Search ─────────────────────────────────────────────────────────────── */}
      <View>
        <View style={[styles.search, focused && styles.searchFocused]}>
          <SearchIcon size={18} color={colors.text.muted} />
          <TextInput
            testID="pc-search"
            value={query}
            onChangeText={onChangeQuery}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 150)}
            placeholder={t('priceCheck.searchPlaceholder')}
            placeholderTextColor={colors.text.muted}
            returnKeyType="search"
            onSubmitEditing={() => canCheck && void check()}
            autoCorrect={false}
            maxLength={120}
            style={[styles.searchInput, inputAlign(isRTL)]}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('common.clear')} hitSlop={8} onPress={() => onChangeQuery('')}>
              <CloseIcon size={16} color={colors.text.muted} />
            </Pressable>
          ) : null}
        </View>
        {picked ? (
          <View style={styles.pickedRow}>
            <View style={[styles.microTag, styles.tagEm]}>
              <AppText variant="bodySm" style={styles.tagTextEm}>
                {t('priceCheck.catalogMatch')}
              </AppText>
            </View>
          </View>
        ) : null}

        {showList ? (
          <View style={styles.suggest} testID="pc-suggestions">
            {list.map((s, i) => (
              <Pressable key={s.key} testID={`pc-suggestion-${i}`} accessibilityRole="button" onPress={() => pick(s)} style={[styles.suggestRow, i > 0 && styles.divider]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="bodyMd" numberOfLines={1}>
                    {s.title}
                  </AppText>
                  <AppText variant="bodySm" style={styles.muted}>
                    {t(`categories.${s.category}`)}
                  </AppText>
                </View>
                {s.medianPrice ? (
                  <AppText variant="bodySm" style={styles.muted}>
                    {`~${formatMoney(s.medianPrice, s.currency)}`}
                  </AppText>
                ) : null}
              </Pressable>
            ))}
            {!exactInList ? (
              <Pressable testID="pc-free-text" accessibilityRole="button" onPress={() => void check()} style={[styles.suggestRow, list.length > 0 && styles.divider]}>
                <SearchIcon size={15} color={colors.accent.emerald} />
                <AppText variant="bodyMd" style={{ flex: 1, color: colors.accent.emerald }} numberOfLines={1}>
                  {t('priceCheck.freeText', { q: query.trim() })}
                </AppText>
              </Pressable>
            ) : null}
            {suggestions.isFetching && !list.length ? <ActivityIndicator style={{ padding: spacing[3] }} color={colors.text.muted} /> : null}
          </View>
        ) : null}
      </View>

      {/* ── Condition (3-tap) ──────────────────────────────────────────────────── */}
      <View style={{ gap: spacing[2] }}>
        <AppText variant="labelCaps">{t('priceCheck.condition')}</AppText>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {PRICE_CHECK_CONDITIONS.map((c) => {
            const on = c === condition;
            return (
              <Pressable
                key={c}
                testID={`pc-cond-${c}`}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCondition(c);
                }}
                style={[styles.chip, on && styles.chipOn]}
              >
                <AppText variant="bodyMd" style={{ color: on ? colors.accent.emerald : colors.text.primary }}>
                  {CONDITION_LABEL[c][language === 'he' ? 'he' : 'en']}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* ── Optional asking price ──────────────────────────────────────────────── */}
      <View style={{ gap: spacing[2] }}>
        <AppText variant="labelCaps">{t('priceCheck.askingLabel', { symbol: SYMBOL[currency] })}</AppText>
        <View style={styles.askRow}>
          <AppText variant="titleMd" style={styles.muted}>
            {SYMBOL[currency]}
          </AppText>
          <TextInput
            testID="pc-asking"
            value={asking}
            onChangeText={(v) => setAsking(v.replace(/[^\d.,]/g, ''))}
            keyboardType="decimal-pad"
            maxLength={9}
            placeholder={t('priceCheck.askingPlaceholder')}
            placeholderTextColor={colors.text.muted}
            style={[styles.askInput, ltrInput]}
          />
        </View>
      </View>

      <Button testID="pc-check" label={busy ? t('priceCheck.checking') : t('priceCheck.cta')} loading={busy} disabled={!canCheck} onPress={() => void check()} icon={<TagIcon size={18} color={colors.text.onEmerald} />} />

      {usage ? (
        <AppText variant="bodySm" style={[styles.muted, styles.center]} testID="pc-usage">
          {usage.plan === 'pro' ? t('priceCheck.usagePro') : t('priceCheck.usageFree', { left: usage.remaining, limit: usage.limit })}
        </AppText>
      ) : (
        <AppText variant="bodySm" style={[styles.muted, styles.center]}>
          {t('priceCheck.noPhotoHint')}
        </AppText>
      )}

      {limitHit ? (
        <Pressable style={styles.notice} onPress={() => openPaywall('price_check_limit')} testID="pc-limit">
          <AlertIcon size={16} color={colors.semantic.amber} />
          <AppText variant="bodySm" style={{ flex: 1 }}>
            {t('priceCheck.limitBody')}
          </AppText>
        </Pressable>
      ) : null}

      {/* ── Result ────────────────────────────────────────────────────────────── */}
      {result && val?.status === 'insufficient_comps' ? (
        <View style={styles.notice} testID="pc-no-data">
          <AlertIcon size={16} color={colors.semantic.amber} />
          <AppText variant="bodySm" style={{ flex: 1 }}>
            {t('priceCheck.noData', { item: result.item.title })}
          </AppText>
        </View>
      ) : null}

      {result && val?.status === 'ok' ? (
        <View style={styles.card} testID="pc-result">
          <AppText variant="labelCaps">{t('priceCheck.estimate')}</AppText>
          <AppText variant="titleItem" numberOfLines={2}>
            {result.item.title}
          </AppText>
          <View testID="pc-fair">
            <Money value={val.fairPrice} currency={val.currency} size={40} hero />
          </View>
          <AppText variant="bodySm" style={styles.secondary}>
            {`${CONDITION_LABEL[condition][language === 'he' ? 'he' : 'en']} · ${t('priceCheck.fairRange', { range: formatMoneyRange(val.quickSale, val.topDollar, val.currency) })}`}
          </AppText>

          {val.flags.limitedData ? (
            <View style={styles.notice} testID="pc-limited">
              <AlertIcon size={16} color={colors.semantic.amber} />
              <AppText variant="bodySm" style={{ flex: 1 }}>
                {t('result.limitedData')}
              </AppText>
            </View>
          ) : null}

          <View style={styles.tierRow}>
            {TIERS.map((k) => (
              <View key={k} style={[styles.tierCol, k === 'fairPrice' && styles.tierOn]} testID={`pc-tier-${k}`}>
                <AppText variant="bodySm" style={{ fontSize: 12, color: k === 'fairPrice' ? colors.text.primary : colors.text.secondary }}>
                  {t(`result.tiers.${k}`)}
                </AppText>
                <Money value={val[k]} currency={val.currency} size={16} color={k === 'fairPrice' ? colors.text.primary : extraColors.tierPriceIdle} />
                <AppText variant="bodySm" style={{ color: colors.text.muted, fontSize: 11 }}>
                  {t(`result.eta.${k}`)}
                </AppText>
              </View>
            ))}
          </View>

          <View style={styles.microRow}>
            <View style={styles.micro}>
              <AppText variant="labelCaps">{t('result.demand')}</AppText>
              <AppText variant="bodySm" testID="pc-demand">
                {val.proof === 'sold' ? t(demandLabel(val.demandScore), { score: val.demandScore }) : t('result.demandUnknown')}
              </AppText>
              <View style={styles.sig}>
                {[5, 7, 9, 11, 14].map((h, i) => (
                  <View key={h} style={[styles.sigBar, { height: h }, val.proof === 'sold' && i < Math.max(1, Math.round(val.demandScore / 20)) && { backgroundColor: colors.accent.emerald }]} />
                ))}
              </View>
            </View>
            <View style={styles.micro}>
              <AppText variant="labelCaps">{t('priceCheck.basedOn')}</AppText>
              {val.n > 0 ? <AppText variant="bodySm">{val.proof === 'sold' ? t('priceCheck.soldProof', { n: val.n }) : t('priceCheck.activeProof', { n: val.n })}</AppText> : null}
              {val.newPrices ? (
                <AppText variant="bodySm" testID="pc-new-prices">
                  {t('priceCheck.newPrices', { n: val.newPrices })}
                </AppText>
              ) : null}
              {val.proof !== 'sold' && usage?.plan !== 'pro' ? (
                <Pressable onPress={() => openPaywall('locked_comps')} hitSlop={6}>
                  <AppText variant="bodySm" style={{ color: colors.accent.emerald, fontSize: 12 }}>
                    {t('result.unlockSoldProofShort')}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}

      {result && val?.status === 'ok' && verdict ? (
        <VerdictCard verdict={verdict} msgLang={msgLang} setMsgLang={setMsgLang} preview={negotiationMessage({ verdict, tiers: val, itemName: result.item.title, condition }, msgLang)} onCopy={() => void copyMessage(verdict)} />
      ) : null}
      {result && val?.status === 'ok' && !verdict ? (
        <AppText variant="bodySm" style={[styles.muted, styles.center]}>
          {t('priceCheck.addAskingHint')}
        </AppText>
      ) : null}
    </View>
  );
}

export function demandLabel(score: number): 'result.demandVeryHigh' | 'result.demandHigh' | 'result.demandMedium' | 'result.demandLow' {
  if (score >= 85) return 'result.demandVeryHigh';
  if (score >= 70) return 'result.demandHigh';
  if (score >= 50) return 'result.demandMedium';
  return 'result.demandLow';
}

function VerdictCard({
  verdict: v,
  preview,
  msgLang,
  setMsgLang,
  onCopy,
}: {
  verdict: DealVerdict;
  preview: string;
  msgLang: 'en' | 'he';
  setMsgLang: (l: 'en' | 'he') => void;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const tone = v.kind === 'steal' ? styles.vSteal : v.kind === 'overpriced' ? styles.vOver : styles.vFair;
  const accent = v.kind === 'steal' ? colors.accent.emerald : v.kind === 'overpriced' ? colors.semantic.coral : colors.text.primary;
  const $ = (n: number) => formatMoney(n, v.currency);

  return (
    <View style={[styles.card, tone]} testID={`pc-verdict-${v.kind}`}>
      <View style={styles.verdictHead}>
        <View style={[styles.microTag, { borderColor: accent }]}>
          <AppText variant="labelCaps" style={{ color: accent }}>
            {t(`priceCheck.verdict.${v.kind}`)}
          </AppText>
        </View>
        <AppText variant="bodySm" style={styles.muted}>
          {t('priceCheck.askingIs', { price: $(v.asking) })}
        </AppText>
      </View>

      {v.kind === 'steal' ? (
        <>
          <AppText variant="titleMd">{t('priceCheck.stealHeadline', { pct: v.diffPct })}</AppText>
          <AppText variant="bodyMd" style={styles.secondary}>
            {t('priceCheck.savings', { amount: $(v.savings!) })}
          </AppText>
          <AppText variant="bodyMd" style={styles.secondary}>
            {t('priceCheck.flip', { range: formatMoneyRange(v.flip!.low, v.flip!.high, v.currency) })}
          </AppText>
          {v.strong ? (
            <AppText variant="bodySm" style={{ color: colors.accent.emerald }}>
              {t('priceCheck.belowQuick')}
            </AppText>
          ) : null}
        </>
      ) : null}
      {v.kind === 'fair' ? (
        <>
          <AppText variant="titleMd">{t('priceCheck.fairHeadline')}</AppText>
          <AppText variant="bodyMd" style={styles.secondary}>
            {t('priceCheck.fairBand', { range: formatMoneyRange(v.fairLow, v.fairHigh, v.currency) })}
          </AppText>
          {v.offer < v.asking ? (
            <AppText variant="bodyMd" style={styles.secondary}>
              {t('priceCheck.tryOffer', { price: $(v.offer) })}
            </AppText>
          ) : null}
        </>
      ) : null}
      {v.kind === 'overpriced' ? (
        <>
          <AppText variant="titleMd">{t('priceCheck.overHeadline', { pct: v.diffPct })}</AppText>
          <AppText variant="bodyMd" style={styles.secondary}>
            {t('priceCheck.overBy', { amount: $(v.diff) })}
          </AppText>
          <View style={styles.counter}>
            <AppText variant="bodySm" style={styles.secondary}>
              {t('priceCheck.counterOffer')}
            </AppText>
            <Money value={v.offer} currency={v.currency} size={22} />
          </View>
        </>
      ) : null}

      {v.suspicious ? (
        <View style={[styles.notice, styles.noticeInline]} testID="pc-suspicious">
          <AlertIcon size={16} color={colors.semantic.amber} />
          <AppText variant="bodySm" style={{ flex: 1 }}>
            {t('priceCheck.suspicious')}
          </AppText>
        </View>
      ) : null}

      <View style={styles.msgHead}>
        <AppText variant="labelCaps">{t('priceCheck.message')}</AppText>
        <View style={styles.langSeg}>
          {(['he', 'en'] as const).map((l) => (
            <Pressable key={l} testID={`pc-msg-${l}`} accessibilityRole="button" accessibilityState={{ selected: msgLang === l }} onPress={() => setMsgLang(l)} style={[styles.langBtn, msgLang === l && styles.langOn]}>
              <AppText variant="bodySm" style={{ fontSize: 12, color: msgLang === l ? colors.accent.emerald : colors.text.secondary }}>
                {l === 'he' ? 'עברית' : 'English'}
              </AppText>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={styles.quote}>
        <AppText variant="bodySm" style={[styles.secondary, { writingDirection: msgLang === 'he' ? 'rtl' : 'ltr' }]} testID="pc-message">
          {preview}
        </AppText>
      </View>
      <Button testID="pc-copy" variant="secondary" label={t('priceCheck.copyMessage')} icon={<CopyIcon size={16} color={colors.text.primary} />} onPress={onCopy} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: layout.sectionGap },
  muted: { color: colors.text.muted },
  secondary: { color: colors.text.secondary },
  center: { textAlign: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 48,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
  },
  searchFocused: { borderColor: colors.border.emeraldSelected },
  searchInput: { flex: 1, color: colors.text.primary, fontSize: 15, paddingVertical: spacing[3] },
  pickedRow: { flexDirection: 'row', marginTop: spacing[2] },
  suggest: {
    marginTop: spacing[1],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface1,
    overflow: 'hidden',
  },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: metrics.optionRowMin, paddingHorizontal: spacing[3], paddingVertical: spacing[2] },
  divider: { borderTopWidth: metrics.hairline, borderTopColor: colors.border.divider },
  chips: { flexDirection: 'row', gap: spacing[2] },
  chip: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
  },
  chipOn: { borderColor: colors.border.emeraldSelected, backgroundColor: colors.accent.emeraldSoft },
  askRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 48,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
  },
  askInput: { flex: 1, color: colors.text.primary, fontSize: 17, paddingVertical: spacing[3] },
  card: {
    padding: layout.cardPadding,
    gap: spacing[2],
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
  },
  tierRow: { flexDirection: 'row', marginTop: spacing[2], borderTopWidth: metrics.hairline, borderColor: colors.border.divider },
  tierCol: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: spacing[3], borderBottomWidth: metrics.tierUnderline, borderColor: 'transparent' },
  tierOn: { borderColor: colors.accent.emerald },
  microRow: { flexDirection: 'row', gap: spacing[2] },
  micro: { flex: 1, gap: 3, padding: spacing[3], borderRadius: radii.control, backgroundColor: colors.bg.surface2 },
  sig: { flexDirection: 'row', alignItems: 'flex-end', gap: 3, marginTop: 2 },
  sigBar: { width: 4, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  microTag: {
    height: metrics.microTagHeight + 4,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
    borderRadius: extraRadii.stepChip,
    borderWidth: metrics.hairline,
    borderColor: extraColors.fairBorder,
  },
  tagEm: { borderColor: extraColors.greatDealBorder, backgroundColor: colors.accent.emeraldSoft },
  tagTextEm: { color: colors.accent.emerald, fontSize: 12 },
  verdictHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  vSteal: { borderColor: extraColors.greatDealBorder },
  vFair: { borderColor: colors.border.hairlineStrong },
  vOver: { borderColor: 'rgba(239, 68, 68, 0.45)' },
  counter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing[3], borderRadius: radii.control, backgroundColor: colors.bg.surface2 },
  notice: {
    flexDirection: 'row',
    gap: spacing[2],
    alignItems: 'center',
    padding: spacing[3],
    borderRadius: radii.control,
    backgroundColor: colors.semantic.amberSoft,
    borderWidth: metrics.hairline,
    borderColor: colors.semantic.amberBorder,
  },
  noticeInline: { marginTop: spacing[1] },
  msgHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing[2] },
  langSeg: { flexDirection: 'row', gap: spacing[1] },
  langBtn: { paddingHorizontal: spacing[2], paddingVertical: spacing[1], borderRadius: extraRadii.stepChip, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
  langOn: { borderColor: colors.border.emeraldSelected, backgroundColor: colors.accent.emeraldSoft },
  quote: { padding: spacing[3], borderRadius: radii.control, backgroundColor: colors.bg.surface2, borderStartWidth: 2, borderStartColor: colors.accent.emerald },
});
