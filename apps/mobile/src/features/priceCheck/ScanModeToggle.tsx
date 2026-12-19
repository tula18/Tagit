/** [Camera | Price Check] segmented toggle at the top of the Scan screen (Market States B and C). */
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, metrics, radii, spacing } from '@/lib/theme';

export type ScanView = 'camera' | 'price';

export function ScanModeToggle({ value, onChange }: { value: ScanView; onChange: (v: ScanView) => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.seg} accessibilityRole="tablist" testID="scan-mode-toggle">
      {(['camera', 'price'] as const).map((v) => {
        const on = v === value;
        return (
          <Pressable
            key={v}
            testID={`scan-mode-${v}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => {
              if (on) return;
              void Haptics.selectionAsync();
              onChange(v);
            }}
            style={[styles.btn, on && styles.on]}
          >
            <AppText variant="bodySm" style={{ color: on ? colors.accent.emerald : colors.text.secondary }}>
              {t(v === 'camera' ? 'priceCheck.modeCamera' : 'priceCheck.modePrice')}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  seg: {
    flexDirection: 'row',
    alignSelf: 'center',
    padding: 3,
    gap: 2,
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.cameraScrim,
  },
  btn: { minWidth: 104, alignItems: 'center', paddingVertical: spacing[1] + 2, paddingHorizontal: spacing[3], borderRadius: radii.control - 3, borderWidth: metrics.hairline, borderColor: 'transparent' },
  on: { backgroundColor: colors.accent.emeraldSoft, borderColor: colors.border.emeraldSelected },
});
