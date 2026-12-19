/**
 * Price Check client: autocomplete straight from item_cache (security-definer RPC, no Edge Function
 * hop, so suggestions feel instant) and POST /price-check for the valuation (device headers attached,
 * so the daily Free count follows the phone, not just the account).
 */
import {
  type DealVerdict,
  dealVerdict,
  type PriceCheckCondition,
  type PriceCheckRequest,
  type PriceCheckResponse,
  type PriceCheckSuggestion,
  type PriceCheckUsage,
  type PriceCheckValuation,
} from '@tagit/shared/priceCheck';
import type { Category, Currency } from '@tagit/shared/pricing';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { callFunction } from '@/lib/api';
import { getSupabase } from '@/lib/supabase';

export type { DealVerdict, PriceCheckCondition, PriceCheckResponse, PriceCheckSuggestion, PriceCheckUsage, PriceCheckValuation };

interface SuggestRow {
  key: string;
  title: string | null;
  category: string;
  median_price: number | string | null;
  currency: Currency;
  sample_size: number;
}

export async function fetchSuggestions(q: string): Promise<PriceCheckSuggestion[]> {
  const { data, error } = await getSupabase().rpc('price_check_suggest', { p_q: q, p_limit: 6 });
  if (error) throw new Error(error.message);
  return ((data ?? []) as SuggestRow[]).map((r) => ({
    key: r.key,
    title: r.title ?? '',
    category: r.category as Category,
    medianPrice: r.median_price === null ? null : Number(r.median_price),
    currency: r.currency,
    sampleSize: r.sample_size,
  }));
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useSuggestions(query: string, enabled: boolean) {
  const q = useDebounced(query.trim(), 120);
  return useQuery({
    queryKey: ['price-suggest', q],
    queryFn: () => fetchSuggestions(q),
    enabled: enabled && q.length >= 2,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function runPriceCheck(body: PriceCheckRequest): Promise<PriceCheckResponse> {
  return callFunction<PriceCheckResponse>('price-check', body, { attest: true });
}

/** Parses the asking-price field ("1,250" / "1250.5" / "") → positive number or null. */
export function parseAsking(raw: string): number | null {
  const n = Number(raw.replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Verdict recomputed on device as the asking price is typed (no extra request, no extra count). */
export function liveVerdict(v: PriceCheckValuation | undefined, askingRaw: string): DealVerdict | null {
  const asking = parseAsking(askingRaw);
  return v && asking ? dealVerdict(v, asking) : null;
}
