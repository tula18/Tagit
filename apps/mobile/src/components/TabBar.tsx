/**
 * 3-tab floating frosted bar (§4.4): Market | Scan (center raised 56px emerald FAB, no glow) | My Stuff.
 * Market State A swaps the first tab for Price Check; State B labels Market with a SOON micro-tag.
 * Active tab = emerald indicator only. In RTL the row order flips automatically (flexDirection: 'row').
 */
import type { BottomTabBarProps } from 'expo-router/tabs';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { LayersIcon, ScanTagIcon, StorefrontIcon, TagIcon } from '@/components/icons';
import { tabsFor, useMarketMode } from '@/lib/flags';
import { colors, metrics, spacing } from '@/lib/theme';

const LABEL_KEY: Record<string, string> = { price: 'tabs.priceCheck', market: 'tabs.market', index: 'tabs.scan', me: 'tabs.myStuff' };

export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const mode = useMarketMode();
  const visible = tabsFor(mode) as string[];
  const activeKey = state.routes[state.index]?.key;

  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom, height: metrics.tabBarHeight + insets.bottom }]}>
      {state.routes.filter((route) => visible.includes(route.name)).map((route) => {
        const focused = route.key === activeKey;
        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        };
        const label = t(LABEL_KEY[route.name] ?? route.name);

        if (route.name === 'index') {
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: focused }} onPress={onPress} style={styles.fabSlot}>
              <View style={styles.fab}>
                <ScanTagIcon size={26} color={colors.text.onEmerald} />
              </View>
            </Pressable>
          );
        }

        const color = focused ? colors.text.primary : colors.text.muted;
        const Icon = route.name === 'market' ? StorefrontIcon : route.name === 'price' ? TagIcon : LayersIcon;
        const soon = route.name === 'market' && mode === 'waitlist';
        return (
          <Pressable key={route.key} accessibilityRole="tab" accessibilityLabel={soon ? `${label} · ${t('tabs.soon')}` : label} accessibilityState={{ selected: focused }} onPress={onPress} style={styles.tab}>
            <Icon color={color} />
            <View style={styles.labelRow}>
              <AppText variant="bodySm" style={[styles.label, { color }]}>
                {label}
              </AppText>
              {soon ? (
                <AppText variant="bodySm" style={styles.soon}>
                  {t('tabs.soon')}
                </AppText>
              ) : null}
            </View>
            <View style={[styles.indicator, focused && styles.indicatorActive]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.bg.tabBar,
    borderTopWidth: metrics.hairline,
    borderTopColor: colors.border.tabTop,
    position: 'absolute',
    start: 0,
    end: 0,
    bottom: 0,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: spacing[2] },
  label: { fontSize: 11, lineHeight: 14 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  soon: { fontSize: 8, lineHeight: 11, letterSpacing: 0.4, color: colors.accent.emerald, borderWidth: metrics.hairline, borderColor: colors.border.emeraldSelected, borderRadius: 3, paddingHorizontal: 3 },
  indicator: { marginTop: spacing[1], width: 18, height: 2, borderRadius: 1, backgroundColor: 'transparent' },
  indicatorActive: { backgroundColor: colors.accent.emerald },
  fabSlot: { flex: 1, alignItems: 'center' },
  fab: {
    width: metrics.scanFab,
    height: metrics.scanFab,
    borderRadius: metrics.scanFab / 2,
    backgroundColor: colors.accent.emerald,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -spacing[4],
    borderWidth: 4,
    borderColor: colors.bg.canvas,
  },
});
