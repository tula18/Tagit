/**
 * Auth modal (spec §9.3, zero SMS OTP): guest → Email Magic Link (dev: local Inbucket inbox),
 * Sign in with Apple, Google. In APP_ENV=dev the Apple/Google buttons run the Mock adapters
 * (dev-tools 'mock-oauth'); real adapters stay behind AuthAdapter until Phase 6.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Constants from 'expo-constants';
import { Alert, Linking, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { CloseIcon } from '@/components/icons';
import { Button } from '@/components/ui/Button';
import { sendMagicLink } from '@/lib/auth';
import { isValidEmail } from '@/lib/authLink';
import { marketRoutesEnabled, useMarketMode } from '@/lib/flags';
import { useLocale } from '@/lib/locale';
import { colors, fontFamily, layout, metrics, radii, spacing } from '@/lib/theme';
import { getProviders } from '@/providers';
import { getClientEnv } from '@/providers/config';

export default function AuthScreen() {
  const { t } = useTranslation();
  const marketLive = marketRoutesEnabled(useMarketMode());
  const { isRTL } = useLocale();
  const insets = useSafeAreaInsets();
  const env = getClientEnv();
  const dev = env.appEnv === 'dev';
  // Staging (Phase 6A): Sign in with Apple connects in 6B; Google shows once its OAuth client is configured.
  const staging = env.appEnv === 'staging';
  const googleReady = !!(Constants.expoConfig?.extra as { googleOAuth?: { webClientId?: string } } | undefined)?.googleOAuth?.webClientId;
  const showApple = dev || (!staging && Platform.OS === 'ios');
  const showGoogle = dev || !staging || googleReady;
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState<null | 'email' | 'apple' | 'google'>(null);

  async function run(kind: 'email' | 'apple' | 'google') {
    setBusy(kind);
    try {
      if (kind === 'email') {
        await sendMagicLink(email.trim());
        setSent(true);
      } else {
        const auth = getProviders().auth;
        await (kind === 'apple' ? auth.signInWithApple() : auth.signInWithGoogle());
        router.back();
      }
    } catch (e) {
      getProviders().telemetry.captureException(e, { where: `auth:${kind}` });
      Alert.alert(t('errors.generic'));
    } finally {
      setBusy(null);
    }
  }

  // Local mail UI (Inbucket/Mailpit) on :54324 next to the local Supabase API.
  const inboxUrl = env.supabaseUrl.replace(/:\d+$/, ':54324');

  return (
    <View style={[styles.root, { paddingTop: insets.top + spacing[3], paddingBottom: insets.bottom + spacing[5] }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common.close')} onPress={() => router.back()} style={styles.close}>
        <CloseIcon size={20} color={colors.text.primary} />
      </Pressable>
      <View style={{ gap: spacing[2], marginTop: spacing[6] }}>
        <AppText variant="titleLg">{t('auth.title')}</AppText>
        <AppText variant="bodyMd" style={{ color: colors.text.secondary }}>
          {t(marketLive ? 'auth.subtitle' : 'auth.subtitleNoMarket')}
        </AppText>
      </View>

      <View style={{ gap: spacing[2], marginTop: spacing[6] }}>
        {showApple ? (
          <Button variant="secondary" testID="auth-apple" label={dev ? t('auth.mockApple') : t('auth.apple')} loading={busy === 'apple'} onPress={() => void run('apple')} />
        ) : null}
        {showGoogle ? (
          <Button variant="secondary" testID="auth-google" label={dev ? t('auth.mockGoogle') : t('auth.google')} loading={busy === 'google'} onPress={() => void run('google')} />
        ) : null}
      </View>

      <View style={styles.divider} />

      {sent ? (
        <View style={styles.sent} testID="auth-sent">
          <AppText variant="bodyMd">{t('auth.checkInbox')}</AppText>
          {dev ? <Button variant="ghost" label={t('auth.openLocalInbox')} onPress={() => void Linking.openURL(inboxUrl)} /> : null}
        </View>
      ) : (
        <View style={{ gap: spacing[2] }}>
          <TextInput
            testID="auth-email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder={t('auth.emailPlaceholder')}
            placeholderTextColor={colors.text.muted}
            style={[styles.input, { textAlign: isRTL ? 'right' : 'left', fontFamily: fontFamily('medium', false) }]}
          />
          <Button testID="auth-send" label={t('auth.sendLink')} disabled={!isValidEmail(email)} loading={busy === 'email'} onPress={() => void run('email')} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg.canvas, paddingHorizontal: layout.screenPadding },
  close: { width: 40, height: 40, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center', borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong },
  divider: { height: metrics.hairline, backgroundColor: colors.border.divider, marginVertical: spacing[5] },
  input: { height: 50, borderRadius: radii.control, backgroundColor: colors.bg.surface1, borderWidth: metrics.hairline, borderColor: colors.border.hairlineStrong, color: colors.text.primary, paddingHorizontal: spacing[3], fontSize: 15 },
  sent: { gap: spacing[2], padding: spacing[4], borderRadius: radii.card, backgroundColor: colors.bg.surface1, borderWidth: metrics.hairline, borderColor: colors.border.emeraldSelected },
});
