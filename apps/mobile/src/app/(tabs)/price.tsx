/** Price Check tab — State A only (ENABLE_MARKET=false, ENABLE_MARKET_WAITLIST=false). */
import { Redirect } from 'expo-router';

import { PriceCheckScreen } from '@/features/priceCheck/PriceCheckScreen';
import { useMarketMode } from '@/lib/flags';

export default function PriceCheckTab() {
  const mode = useMarketMode();
  if (mode !== 'off') return <Redirect href="/" />;
  return <PriceCheckScreen />;
}
