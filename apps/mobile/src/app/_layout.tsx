/**
 * Root layout: env safety guard → providers (adapters) → i18n + RTL guard → fonts → QueryClient → navigation.
 * Supabase/RevenueCat/Sentry/PostHog are all reached through getProviders()/getSupabase(), never directly.
 */
import { Heebo_400Regular, Heebo_500Medium, Heebo_700Bold } from '@expo-google-fonts/heebo';
import {
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { clearLastQuota } from '@/features/scan/session';
import { FatalEnvError } from '@/components/FatalEnvError';
import { PaywallSheet } from '@/features/billing/PaywallSheet';
import { claimPendingReferral } from '@/features/billing/referral';
import { type AppLanguage, initI18n, resolveInitialLanguage } from '@/i18n';
import { ensureDirection } from '@/lib/direction';
import { loadDevFlagOverride } from '@/lib/flags';
import { LocaleProvider } from '@/lib/locale';
import { getSupabase } from '@/lib/supabase';
import { colors } from '@/lib/theme';
import { getProviders } from '@/providers';

void SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
});

type Boot = { state: 'loading' } | { state: 'ready'; language: AppLanguage } | { state: 'error'; error: unknown };

export default function RootLayout() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    Heebo_400Regular,
    Heebo_500Medium,
    Heebo_700Bold,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Throws DEV_MOCKS_FORBIDDEN_OUTSIDE_DEV / MISSING_REQUIRED_SECRETS before anything else runs.
        const providers = getProviders();
        providers.telemetry.init();
        const language = await resolveInitialLanguage();
        await initI18n(language);
        // Dev Menu Market-flag override (APP_ENV=dev only) before the first tab bar render.
        await loadDevFlagOverride();
        // If the native direction doesn't match the language, this flips it and reloads the bundle.
        if (ensureDirection(language)) return;
        if (!cancelled) setBoot({ state: 'ready', language });
      } catch (error) {
        if (!cancelled) setBoot({ state: 'error', error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Telemetry identity + pending referral claim whenever the signed-in user changes.
  useEffect(() => {
    if (boot.state !== 'ready') return;
    let lastUser: string | null | undefined;
    const { data } = getSupabase().auth.onAuthStateChange((_event, session) => {
      const p = getProviders();
      p.telemetry.identify(session?.user.id ?? null);
      // Account switched (guest → Google / Apple / email, sign-out, delete): drop the previous account's
      // cached data (scan allowance, Pro, vault…) so nothing shows the old user's state.
      // (Includes a guest linked in place: same id, but no longer anonymous.)
      const uid = session ? `${session.user.id}:${session.user.is_anonymous ? 'guest' : 'user'}` : null;
      if (lastUser !== undefined && uid !== lastUser) {
        clearLastQuota();
        void queryClient.invalidateQueries();
      }
      lastUser = uid;
      if (session && !session.user.is_anonymous) {
        void p.billing.configure(session.user.id).catch((e: unknown) => p.telemetry.captureException(e, { where: 'billing.configure' }));
        setTimeout(() => void claimPendingReferral(), 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [boot.state]);

  const ready = boot.state === 'error' || (boot.state === 'ready' && (fontsLoaded || !!fontError));
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (boot.state === 'error') return <FatalEnvError error={boot.error} />;
  if (!ready || boot.state !== 'ready') return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <LocaleProvider language={boot.language}>
          <StatusBar style="light" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.bg.canvas },
              animation: 'fade',
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="scan/result" options={{ animation: 'slide_from_bottom' }} />
            <Stack.Screen name="auth/index" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="auth/callback" />
            <Stack.Screen name="listing/[id]" />
            <Stack.Screen name="chat/[threadId]" />
            <Stack.Screen name="r/[code]" options={{ animation: 'none' }} />
          </Stack>
          <PaywallSheet />
        </LocaleProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
