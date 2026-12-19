/**
 * 9:16 Share Story Card (design system Screen 5): matte #0C0E12, 18px radius, 2px emerald top
 * hairline, tracked TAGIT wordmark + טאגאיט, live vault total, top 3 items, understated footer.
 * Captured with react-native-view-shot → native share sheet; the caption is also copied.
 */
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import { type ComponentRef, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { AppText } from '@/components/AppText';
import { CloseIcon, ShareIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Money } from '@/components/ui/Money';
import { formatMoney } from '@/lib/rtl';
import { colors, extraRadii, metrics, spacing } from '@/lib/theme';

import type { VaultItem } from './marketLogic';

export function ShareCardModal({
  visible,
  onClose,
  total,
  items,
  currency,
}: {
  visible: boolean;
  onClose: () => void;
  total: number;
  items: VaultItem[];
  currency: 'ILS' | 'USD';
}) {
  const { t } = useTranslation();
  const card = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);

  const share = async () => {
    setBusy(true);
    try {
      await Clipboard.setStringAsync(t('shareCard.shareMessage', { total: formatMoney(total, currency) }));
      const uri = await captureRef(card as Parameters<typeof captureRef>[0], {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      if (await Sharing.isAvailableAsync())
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: t('shareCard.copyShare'),
        });
      else Alert.alert(t('shareCard.copied'));
    } catch {
      Alert.alert(t('shareCard.shareFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.scrim}>
        <Pressable style={styles.close} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('shareCard.close')}>
          <CloseIcon size={22} color={colors.text.primary} />
        </Pressable>

        <View ref={card} collapsable={false} style={styles.card} testID="share-card">
          <View style={styles.hairline} />
          <View style={styles.brandRow}>
            <AppText variant="labelCapsShare" style={styles.wordmark}>
              {t('shareCard.wordmark')}
            </AppText>
            <AppText variant="bodySm" style={{ color: colors.text.secondary }}>
              {t('shareCard.wordmarkHe')}
            </AppText>
          </View>
          <View style={{ marginTop: spacing[8], gap: spacing[1] }}>
            <AppText variant="labelCapsShare">{t('shareCard.worth')}</AppText>
            <Money value={total} currency={currency} size={40} hero />
          </View>
          <View style={{ marginTop: spacing[6] }}>
            <AppText variant="labelCapsShare" style={{ marginBottom: spacing[2] }}>
              {t('shareCard.topItems')}
            </AppText>
            {items.map((it, i) => (
              <View key={it.id} style={[styles.itemRow, i > 0 && styles.divider]}>
                <View style={styles.thumb}>
                  <AppText variant="tagMicro" style={{ color: colors.text.secondary }}>
                    {it.title.charAt(0)}
                  </AppText>
                </View>
                <AppText variant="bodySm" numberOfLines={1} style={{ flex: 1 }}>
                  {it.title}
                </AppText>
                <Money value={it.value} currency={currency} size={14} color={colors.accent.emerald} />
              </View>
            ))}
          </View>
          <View style={{ flex: 1 }} />
          <AppText variant="labelCapsShare" style={{ textAlign: 'center' }}>
            {t('shareCard.footer')}
          </AppText>
        </View>

        <View style={{ width: metrics.storyCard.width, marginTop: spacing[5] }}>
          <Button label={t('shareCard.copyShare')} icon={<ShareIcon size={18} color={colors.text.onEmerald} />} loading={busy} onPress={() => void share()} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    position: 'absolute',
    top: 56,
    end: 20,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: metrics.storyCard.width,
    height: metrics.storyCard.height,
    backgroundColor: colors.bg.shareCard,
    borderRadius: extraRadii.storyCard,
    borderWidth: metrics.hairline,
    borderColor: colors.border.shareCard,
    padding: spacing[5],
    overflow: 'hidden',
  },
  hairline: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 2,
    backgroundColor: colors.accent.emerald,
  },
  brandRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing[1],
  },
  wordmark: { color: colors.text.primary },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[2],
  },
  divider: {
    borderTopWidth: metrics.hairline,
    borderTopColor: colors.border.divider,
  },
  thumb: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: colors.bg.frame,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
