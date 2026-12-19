/** Deep-link target for the Magic Link (tagit://auth/callback#… or ?token_hash=…). */
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { handleAuthCallback } from '@/lib/auth';
import { colors } from '@/lib/theme';
import { getProviders } from '@/providers';

export default function AuthCallback() {
  const url = Linking.useURL();
  useEffect(() => {
    if (!url) return;
    void handleAuthCallback(url)
      .catch((e: unknown) => {
        getProviders().telemetry.captureException(e, { where: 'auth:callback' });
        return false;
      })
      .finally(() => router.replace('/'));
  }, [url]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg.canvas }}>
      <ActivityIndicator color={colors.accent.emerald} />
    </View>
  );
}
