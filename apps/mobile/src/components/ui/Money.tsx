/** Price text: currency glyph at 65% size, top-aligned; tabular numerals; tracked -0.03em / hero -0.04em. */
import { StyleSheet, Text, View } from 'react-native';

import { useLocale } from '@/lib/locale';
import { CURRENCY_GLYPH_SCALE, colors, fontFamily, moneyTracking } from '@/lib/theme';

export function Money({ value, currency, size, hero, color = colors.text.primary }: { value: number; currency: 'ILS' | 'USD'; size: number; hero?: boolean; color?: string }) {
  const { isRTL } = useLocale();
  const glyph = currency === 'ILS' ? '₪' : '$';
  const family = fontFamily('bold', false);
  return (
    // Prices always read LTR ("₪1,240"), even inside Hebrew layouts. The row still sits on the reading side: right in Hebrew.
    <View style={[styles.row, { direction: 'ltr', justifyContent: isRTL ? 'flex-end' : 'flex-start' }]} accessibilityLabel={`${glyph}${Math.round(value)}`}>
      <Text style={{ fontFamily: family, color, fontSize: size * CURRENCY_GLYPH_SCALE, lineHeight: size * 1.05, marginTop: size * 0.04 }}>{glyph}</Text>
      <Text style={{ fontFamily: family, color, fontSize: size, lineHeight: size * 1.1, letterSpacing: moneyTracking(size, hero), fontVariant: ['tabular-nums'], writingDirection: isRTL ? 'ltr' : undefined }}>
        {Math.round(value).toLocaleString('en-US')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'flex-start' } });
