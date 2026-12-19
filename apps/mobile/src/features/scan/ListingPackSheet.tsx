/**
 * Smart Listing Pack coach (prototype coachSheet): 1. save clean photos to a "Tagit" album
 * (re-encoded WebP uploads carry no EXIF/location), 2. copy the deterministic listing copy,
 * 3. open the platform. Copy text comes from Stage B's generateListingCopy (server).
 * With onPlatformChange the sheet shows a [Yad2 | Facebook | eBay] switch (the Smart Listing Pack CTA
 * when Tagit Market is off).
 */
import type { ListingCopy } from '@tagit/shared/templates';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Album, Asset, requestPermissionsAsync } from 'expo-media-library';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Linking, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { CheckIcon, CopyIcon, ExternalIcon, ImageIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { colors, radii, spacing } from '@/lib/theme';

export type PackPlatform = 'yad2' | 'facebook' | 'ebay';

const URLS: Record<PackPlatform, string> = {
  yad2: 'https://www.yad2.co.il/',
  facebook: 'https://www.facebook.com/marketplace/create/item',
  ebay: 'https://www.ebay.com/sl/sell',
};

export function packText(copy: ListingCopy, platform: PackPlatform, price: string): string {
  if (platform === 'yad2') return `${copy.yad2_title_he}\n\n${copy.yad2_desc_he}\n\n${price}`;
  if (platform === 'facebook') return `${copy.fb_title}\n\n${copy.fb_desc}\n\n${price}`;
  return `${copy.ebay_title_en}\n\n${copy.ebay_desc_en}\n\n${price}`;
}

function Step({ n, done, title }: { n: number; done: boolean; title: string }) {
  return (
    <View style={styles.step}>
      <View style={[styles.num, done && { backgroundColor: colors.accent.emerald }]}>
        {done ? <CheckIcon size={13} color={colors.text.onEmerald} /> : <AppText variant="bodySm">{n}</AppText>}
      </View>
      <AppText variant="bodyMd" style={{ flex: 1 }}>
        {title}
      </AppText>
    </View>
  );
}

export const PACK_PLATFORMS: PackPlatform[] = ['yad2', 'facebook', 'ebay'];

export function ListingPackSheet({
  platform,
  copy,
  price,
  photoUris,
  onClose,
  onPlatformChange,
}: {
  platform: PackPlatform | null;
  copy: ListingCopy;
  price: string;
  photoUris: string[];
  onClose: () => void;
  onPlatformChange?: (p: PackPlatform) => void;
}) {
  const { t } = useTranslation();
  const [done, setDone] = useState<Set<number>>(new Set());
  const mark = (n: number) => setDone((d) => new Set(d).add(n));
  if (!platform) return null;
  const name = t(`listingPack.${platform}`);
  const text = packText(copy, platform, price);
  const rtl = platform === 'yad2' || (platform === 'facebook' && /[\u0590-\u05FF]/.test(copy.fb_title));

  async function savePhotos() {
    const perm = await requestPermissionsAsync(true);
    if (!perm.granted) return;
    try {
      // Album "Tagit" (spec §4.5 Listing Packs): create it on first use, else add to it.
      const album = await Album.get('Tagit');
      if (album) await Promise.all(photoUris.map((u) => Asset.create(u, album)));
      else await Album.create('Tagit', await Promise.all(photoUris.map((u) => Asset.create(u))), true);
      mark(1);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert(t('errors.generic'));
    }
  }

  async function copyText() {
    await Clipboard.setStringAsync(text);
    mark(2);
    void Haptics.selectionAsync();
  }

  return (
    <Sheet visible onClose={onClose} testID="pack-sheet">
      <AppText variant="titleMd">{t('listingPack.title', { platform: name })}</AppText>
      {onPlatformChange ? (
        <View style={styles.switch} accessibilityRole="tablist">
          {PACK_PLATFORMS.map((p) => {
            const active = p === platform;
            return (
              <Pressable
                key={p}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                testID={`pack-platform-${p}`}
                onPress={() => {
                  if (active) return;
                  setDone(new Set());
                  void Haptics.selectionAsync();
                  onPlatformChange(p);
                }}
                style={[styles.switchItem, active && styles.switchActive]}
              >
                <AppText variant="bodySm" style={{ color: active ? colors.accent.emerald : colors.text.secondary }}>
                  {t(`listingPack.short.${p}`)}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Step n={1} done={done.has(1)} title={t('listingPack.coachStep1')} />
      <Step n={2} done={done.has(2)} title={t('listingPack.coachStep2')} />
      <Step n={3} done={done.has(3)} title={t('listingPack.coachStep3')} />
      <View style={styles.copyBox}>
        <AppText variant="bodySm" selectable style={{ writingDirection: rtl ? 'rtl' : 'ltr', textAlign: rtl ? 'right' : 'left' }} testID="pack-text">
          {text}
        </AppText>
      </View>
      <Button variant="secondary" icon={<ImageIcon size={17} color={colors.text.primary} />} label={t('listingPack.savePhotos')} onPress={() => void savePhotos()} />
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Button variant="secondary" icon={<CopyIcon size={17} color={colors.text.primary} />} label={done.has(2) ? t('common.copied') : t('listingPack.copyText')} onPress={() => void copyText()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            icon={<ExternalIcon size={16} color={colors.text.onEmerald} />}
            label={t('listingPack.open', { platform: name })}
            onPress={() => {
              mark(3);
              void Linking.openURL(URLS[platform]);
            }}
          />
        </View>
      </View>
      <Button variant="ghost" label={t('common.done')} onPress={onClose} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  num: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg.surface2 },
  copyBox: { backgroundColor: colors.bg.surface2, borderRadius: radii.control, padding: spacing[3], borderWidth: 1, borderColor: colors.border.hairline },
  row: { flexDirection: 'row', gap: spacing[2] },
  switch: { flexDirection: 'row', gap: spacing[1], padding: spacing[1], borderRadius: radii.control, backgroundColor: colors.bg.surface2 },
  switchItem: { flex: 1, alignItems: 'center', paddingVertical: spacing[2], borderRadius: radii.control - 2, borderWidth: 1, borderColor: 'transparent' },
  switchActive: { backgroundColor: colors.accent.emeraldSoft, borderColor: colors.border.emeraldSelected },
});
