/** Scrollable host for <PriceCheckPanel>: the State A tab (title header) or the Scan screen's Price Check segment. */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { colors, layout, metrics, spacing } from '@/lib/theme';

import { PriceCheckPanel } from './PriceCheckPanel';

export function PriceCheckScreen({ top }: { top?: ReactNode }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing[3], paddingBottom: insets.bottom + metrics.tabBarHeight + spacing[6] }]}
      >
        {top ?? (
          <View style={styles.header}>
            <AppText variant="titleLg">{t('priceCheck.title')}</AppText>
            <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
              {t('priceCheck.subtitle')}
            </AppText>
          </View>
        )}
        <PriceCheckPanel />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas },
  content: { paddingHorizontal: layout.screenPadding, gap: layout.sectionGap },
  header: { gap: spacing[1] },
});
