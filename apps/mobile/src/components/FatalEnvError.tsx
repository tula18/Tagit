import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { colors, radii, spacing } from '@/lib/theme';

/**
 * Rendered when boot-time env validation fails (e.g. DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV or missing beta secrets).
 * Uses system fonts and English only: i18n/fonts may be what failed.
 */
export function FatalEnvError({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <View style={styles.root}>
      <View style={styles.card}>
        <Text style={styles.label}>CONFIGURATION ERROR</Text>
        <ScrollView style={styles.scroll}>
          <Text style={styles.body} selectable>
            {message}
          </Text>
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas, justifyContent: 'center', padding: spacing[5] },
  card: {
    backgroundColor: colors.bg.surface1,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.semantic.coral,
    padding: spacing[4],
    maxHeight: '70%',
  },
  label: { color: colors.semantic.coral, fontSize: 10.5, fontWeight: '600', letterSpacing: 1, marginBottom: spacing[2] },
  scroll: { flexGrow: 0 },
  body: { color: colors.text.primary, fontSize: 13, lineHeight: 18, fontFamily: 'monospace' },
});
