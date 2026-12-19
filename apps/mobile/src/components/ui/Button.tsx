/** v4 buttons: emerald primary (54px, 10px radius), hairline secondary (50px). Zero glow. */
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { colors, metrics, radii, spacing } from '@/lib/theme';

interface Props {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  icon?: ReactNode;
  testID?: string;
}

export function Button({ label, onPress, variant = 'primary', disabled, loading, icon, testID }: Props) {
  const primary = variant === 'primary';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : variant === 'secondary' ? styles.secondary : styles.ghost,
        primary && pressed && { backgroundColor: colors.accent.emeraldPressed },
        !primary && pressed && { backgroundColor: colors.bg.surface2 },
        (disabled || loading) && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={primary ? colors.text.onEmerald : colors.text.primary} />
      ) : (
        <View style={styles.row}>
          {icon}
          <AppText variant="titleItem" style={{ color: primary ? colors.text.onEmerald : colors.text.primary }}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radii.control, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[4] },
  primary: { height: metrics.primaryCta, backgroundColor: colors.accent.emerald },
  secondary: { height: metrics.secondaryCta, backgroundColor: colors.bg.surface1, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
  ghost: { height: metrics.secondaryCta, backgroundColor: 'transparent' },
  disabled: { opacity: 0.4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
