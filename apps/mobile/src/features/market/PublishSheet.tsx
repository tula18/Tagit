/** Result → "Post to Tagit Market (1-Tap)" quick-confirm sheet: title, tier price, city, optional WhatsApp. */
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, StyleSheet, TextInput, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ZapIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { Sheet } from '@/components/ui/Sheet';
import { ApiError } from '@/lib/api';
import { useLocale } from '@/lib/locale';
import { inputAlign, ltrInput } from '@/lib/rtl';
import { colors, metrics, radii, spacing } from '@/lib/theme';

import { myWhatsapp, publishListing, saveWhatsapp } from './api';
import { useMarketPlace } from './location';
import { displayIL, marketErrorKey, toE164IL } from './marketLogic';

interface Props {
  visible: boolean;
  onClose: () => void;
  scanId: string;
  title: string;
  description: string;
  price: number;
  currencySymbol: string;
}

export function PublishSheet({ visible, onClose, scanId, title: initialTitle, description: initialDesc, price: initialPrice, currencySymbol }: Props) {
  const { t } = useTranslation();
  const { isRTL, language } = useLocale();
  const place = useMarketPlace();
  const qc = useQueryClient();
  const [title, setTitle] = useState(initialTitle.slice(0, 80));
  const [desc, setDesc] = useState(initialDesc.slice(0, 1500));
  const [price, setPrice] = useState(String(Math.round(initialPrice)));
  const [city, setCity] = useState(language === 'he' ? place.city.he : place.city.en);
  const [wa, setWa] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    void myWhatsapp()
      .then((p) => setWa(displayIL(p)))
      .catch(() => undefined);
  }, [visible]);

  const amount = Number(price.replace(/[^\d.]/g, ''));
  const waE164 = wa.trim() ? toE164IL(wa) : null;
  const waInvalid = !!wa.trim() && !waE164;

  const publish = async () => {
    if (!(amount > 0)) return Alert.alert(t('publish.priceInvalid'));
    if (waInvalid) return Alert.alert(t('publish.whatsappInvalid'));
    setBusy(true);
    try {
      await saveWhatsapp(waE164);
      const r = await publishListing({
        scan_id: scanId,
        title: title.trim(),
        description: desc.trim(),
        asking_price: amount,
        lat: place.lat,
        lng: place.lng,
        city: city.trim(),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await Promise.all([qc.invalidateQueries({ queryKey: ['market-feed'] }), qc.invalidateQueries({ queryKey: ['my-listings'] })]);
      onClose();
      Alert.alert(t(r.moderation === 'approved' ? 'publish.published' : 'publish.underReview'), t('publish.zeroFee'), [
        { text: t('publish.notNow'), style: 'cancel' },
        {
          text: t('publish.viewListing'),
          onPress: () =>
            router.push({
              pathname: '/listing/[id]',
              params: { id: r.listingId },
            }),
        },
      ]);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'GENERIC';
      if (code === 'AUTH_REQUIRED') {
        onClose();
        router.push('/auth');
        return;
      }
      Alert.alert(
        t('publish.title'),
        t(marketErrorKey(code), {
          max: e instanceof ApiError ? e.message : '',
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <AppText variant="titleMd">{t('publish.title')}</AppText>
      <Field label={t('publish.itemTitle')}>
        <TextInput value={title} onChangeText={setTitle} maxLength={80} style={[styles.input, inputAlign(isRTL)]} placeholderTextColor={colors.text.muted} />
      </Field>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Field label={`${t('publish.price')} (${currencySymbol})`}>
            <TextInput value={price} onChangeText={setPrice} keyboardType="number-pad" maxLength={7} style={[styles.input, ltrInput]} />
          </Field>
        </View>
        <View style={{ flex: 1 }}>
          <Field label={t('publish.city')}>
            <TextInput value={city} onChangeText={setCity} maxLength={40} style={[styles.input, inputAlign(isRTL)]} />
          </Field>
        </View>
      </View>
      <Field label={t('publish.description')}>
        <TextInput
          value={desc}
          onChangeText={setDesc}
          multiline
          maxLength={1500}
          placeholder={t('publish.descriptionPlaceholder')}
          placeholderTextColor={colors.text.muted}
          style={[styles.input, styles.multi, inputAlign(isRTL)]}
        />
      </Field>
      <Field label={t('publish.whatsapp')}>
        <TextInput
          value={wa}
          onChangeText={setWa}
          keyboardType="phone-pad"
          placeholder="050-000-0000"
          placeholderTextColor={colors.text.muted}
          style={[styles.input, ltrInput, waInvalid && { borderColor: colors.semantic.coral }]}
        />
        <AppText variant="bodySm" style={styles.muted}>
          {t('publish.whatsappHint')}
        </AppText>
      </Field>
      <Button
        label={t('publish.publish')}
        icon={<ZapIcon size={18} color={colors.text.onEmerald} />}
        loading={busy}
        disabled={!title.trim() || title.trim().length < 3}
        onPress={() => void publish()}
      />
      <AppText variant="bodySm" style={[styles.muted, { textAlign: 'center' }]}>
        {t('publish.zeroFee')}
      </AppText>
    </Sheet>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: spacing[1] }}>
      <AppText variant="labelCaps">{label}</AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing[3] },
  input: {
    minHeight: 48,
    color: colors.text.primary,
    fontSize: 15,
    paddingHorizontal: spacing[3],
    borderRadius: radii.control,
    borderWidth: metrics.hairline,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.bg.surface2,
  },
  multi: { minHeight: 96, paddingTop: spacing[3], textAlignVertical: 'top' },
  muted: { color: colors.text.muted },
});
