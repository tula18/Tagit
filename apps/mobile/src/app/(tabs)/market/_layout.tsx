import { Redirect, Stack } from 'expo-router';

import { MarketComingSoon } from '@/features/market/ComingSoon';
import { useMarketMode } from '@/lib/flags';
import { colors } from '@/lib/theme';

/** State C: the live Market stack. State B: the "Coming Soon" teaser. State A: no Market route at all. */
export default function MarketLayout() {
  const mode = useMarketMode();
  if (mode === 'off') return <Redirect href="/" />;
  if (mode === 'waitlist') return <MarketComingSoon />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg.canvas } }} />;
}
