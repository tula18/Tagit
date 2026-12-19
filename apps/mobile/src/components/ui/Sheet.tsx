/** Bottom sheet: matte surface1, 20px top radius, 36×4 grabber, scrim tap to close. */
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, extraColors, layout, metrics, radii, spacing } from '@/lib/theme';

export function Sheet({ visible, onClose, children, testID }: { visible: boolean; onClose: () => void; children: ReactNode; testID?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.wrap}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="close" />
        <View testID={testID} style={[styles.sheet, { paddingBottom: insets.bottom + spacing[4] }]}>
          <View style={styles.grab} />
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing[4] }}>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.bg.surface1,
    borderTopStartRadius: radii.sheetTop,
    borderTopEndRadius: radii.sheetTop,
    borderTopWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    paddingHorizontal: layout.sheetPadding,
    paddingTop: spacing[2],
  },
  grab: { alignSelf: 'center', width: metrics.grabber.width, height: metrics.grabber.height, borderRadius: 2, backgroundColor: extraColors.sheetGrab, marginBottom: spacing[3] },
});
