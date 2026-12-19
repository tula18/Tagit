/**
 * Referral invite link: https://tagit.app/r/<code> (universal / app link) or tagit://r/<code>.
 * Stores the code, claims it right away when signed in, otherwise asks the user to sign in first.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View } from 'react-native';

import { isGuest } from '@/features/billing/api';
import { claimPendingReferral, rememberReferral } from '@/features/billing/referral';
import { colors } from '@/lib/theme';

export default function ReferralLink() {
  const { t } = useTranslation();
  const { code } = useLocalSearchParams<{ code: string }>();

  useEffect(() => {
    void (async () => {
      router.replace('/');
      if (!(await rememberReferral(String(code ?? '')))) {
        Alert.alert(t('referral.invalid'));
        return;
      }
      if (await isGuest()) {
        Alert.alert(t('referral.saved'));
        router.push('/auth');
        return;
      }
      const status = await claimPendingReferral();
      if (status === 'pending' || status === 'rewarded') Alert.alert(t('referral.claimed'));
    })();
  }, [code, t]);

  return <View style={{ flex: 1, backgroundColor: colors.bg.canvas }} />;
}
