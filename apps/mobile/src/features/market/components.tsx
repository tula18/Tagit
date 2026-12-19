/** Market building blocks: deal micro-tag, feed card, studio photo frame, avatar, inline status, chips. */
import type { FeedListing } from '@tagit/shared/schemas';
import { Image, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AppText } from '@/components/AppText';
import { CheckIcon, ZapIcon } from '@/components/icons';
import { Money } from '@/components/ui/Money';
import { colors, extraColors, extraRadii, metrics, radii, spacing } from '@/lib/theme';

import { initial, timeAgo } from './marketLogic';

import { useNow } from './useNow';
import { isolateAuto } from '@/lib/rtl';

export function DealTag({ badge, mine }: { badge: FeedListing['badge']; mine?: boolean }) {
  const { t } = useTranslation();
  if (mine) {
    return (
      <View style={[styles.tag, { borderColor: extraColors.fairBorder }]}>
        <CheckIcon size={10} color={colors.text.primary} />
        <AppText variant="tagMicro">{t('market.yours')}</AppText>
      </View>
    );
  }
  if (badge === 'great_deal') {
    return (
      <View style={[styles.tag, { borderColor: extraColors.greatDealBorder }]}>
        <ZapIcon size={10} color={colors.accent.emerald} />
        <AppText variant="tagMicro" style={{ color: colors.accent.emerald }}>
          {t('market.greatDeal')}
        </AppText>
      </View>
    );
  }
  if (badge === 'fair') {
    return (
      <View style={[styles.tag, { borderColor: extraColors.fairBorder }]}>
        <AppText variant="tagMicro" style={{ color: colors.text.secondary }}>
          {t('market.fairPrice')}
        </AppText>
      </View>
    );
  }
  return null;
}

/** Monochrome studio frame (#14171D, 10px radius, hairline) — design system §5.8. */
export function StudioPhoto({ uri, style, grayscale = true }: { uri: string | null; style?: ViewStyle; grayscale?: boolean }) {
  return (
    <View style={[styles.frame, style]}>
      {uri ? <Image source={{ uri }} style={[StyleSheet.absoluteFill, grayscale && styles.mono]} resizeMode="cover" accessibilityIgnoresInvertColors /> : null}
    </View>
  );
}

export function ListingCard({ item, onPress, width }: { item: FeedListing; onPress: () => void; width: number }) {
  const { t } = useTranslation();
  const now = useNow();
  const ago = timeAgo(item.createdAt, now);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      style={({ pressed }) => [styles.card, { width }, pressed && { backgroundColor: colors.bg.surface2 }]}
    >
      <View>
        <StudioPhoto uri={item.photoUrl} style={{ height: width * 0.92, borderRadius: 0, borderWidth: 0 }} />
        <View style={styles.tagPos}>
          <DealTag badge={item.liveVerified ? item.badge : 'none'} mine={item.mine} />
        </View>
      </View>
      <View style={styles.body}>
        <Money value={item.askingPrice} currency={item.currency} size={17} />
        <AppText variant="bodyMd" numberOfLines={1}>
          {item.title}
        </AppText>
        <AppText variant="bodySm" numberOfLines={1} style={styles.muted}>
          {isolateAuto(item.city)} · {isolateAuto(t(ago.key, { count: ago.count }))}
        </AppText>
      </View>
    </Pressable>
  );
}

export function Avatar({ name, size = 40 }: { name: string | null | undefined; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <AppText variant="titleItem">{initial(name)}</AppText>
    </View>
  );
}

/** "● VERIFIED" inline indicator (design system §5.9). */
export function InlineStatus({ label, color = colors.accent.emerald }: { label: string; color?: string }) {
  return (
    <View style={styles.inline}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText variant="tagMicro" style={{ color }}>
        {label}
      </AppText>
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      style={[
        styles.chip,
        active && {
          borderColor: colors.border.emeraldSelected,
          backgroundColor: colors.accent.emeraldSoft,
        },
      ]}
    >
      <AppText variant="bodySm" style={{ color: active ? colors.text.primary : colors.text.secondary }}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** Amber scam / safety banner with a 3px start-edge accent (design system Screen 4). */
export function AmberBanner({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  return (
    <View style={styles.amber} accessibilityRole="alert">
      <AppText variant="bodySm" style={{ flex: 1, color: colors.text.primary }}>
        {text}
      </AppText>
      {onDismiss ? (
        <Pressable onPress={onDismiss} hitSlop={10} accessibilityRole="button" accessibilityLabel="dismiss">
          <AppText variant="bodySm" style={{ color: colors.text.muted }}>
            ✕
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: metrics.microTagHeight,
    paddingHorizontal: 6,
    borderRadius: radii.microTag,
    borderWidth: metrics.hairline,
    backgroundColor: extraColors.tagFill,
  },
  frame: {
    backgroundColor: colors.bg.frame,
    borderRadius: extraRadii.frame,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    overflow: 'hidden',
  },
  mono: { opacity: 0.92 },
  card: {
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.feedCard,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    overflow: 'hidden',
  },
  tagPos: { position: 'absolute', top: spacing[2], start: spacing[2] },
  body: { padding: spacing[3], gap: 2 },
  muted: { color: colors.text.muted },
  avatar: {
    backgroundColor: colors.bg.surface2,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: {
    width: metrics.signalDot,
    height: metrics.signalDot,
    borderRadius: metrics.signalDot / 2,
  },
  chip: {
    height: metrics.filterChipHeight,
    paddingHorizontal: spacing[3],
    borderRadius: extraRadii.filterChip,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface1,
    justifyContent: 'center',
  },
  amber: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
    backgroundColor: colors.semantic.amberSoft,
    borderWidth: metrics.hairline,
    borderColor: colors.semantic.amberBorder,
    borderStartWidth: 3,
    borderStartColor: colors.semantic.amber,
    borderRadius: radii.control,
  },
});
