/** Wraps Market / chat / listing routes: outside State C (ENABLE_MARKET=true) they redirect to Scan. */
import { Redirect } from 'expo-router';
import type { ComponentType } from 'react';

import { marketRoutesEnabled, useMarketMode } from '@/lib/flags';

export function withMarketGate<P extends object>(Screen: ComponentType<P>): ComponentType<P> {
  function Gated(props: P) {
    const mode = useMarketMode();
    if (!marketRoutesEnabled(mode)) return <Redirect href="/" />;
    return <Screen {...props} />;
  }
  Gated.displayName = `MarketGate(${Screen.displayName ?? Screen.name})`;
  return Gated;
}
