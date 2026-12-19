/** Service-role Price Check store: item_cache autocomplete / lookup + the daily metering RPC. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { PRICE_CHECK_LIMITS, type PriceCheckSuggestion } from '@tagit/shared/priceCheck/index.ts';
import type { Category, Currency } from '@tagit/shared/pricing/types.ts';

import type { ConsumeResult, PriceCheckStore } from './handlers.ts';

export class SupabasePriceCheckStore implements PriceCheckStore {
  constructor(private readonly db: SupabaseClient) {}

  async suggest(q: string, region: 'IL' | 'US', limit: number): Promise<PriceCheckSuggestion[]> {
    const { data, error } = await this.db.rpc('price_check_suggest', { p_q: q, p_region: region, p_limit: limit });
    if (error) throw new Error(`price_check_suggest: ${error.message}`);
    return ((data ?? []) as { key: string; title: string | null; category: string; median_price: number | null; currency: Currency; sample_size: number }[]).map((r) => ({
      key: r.key,
      title: r.title ?? '',
      category: r.category as Category,
      medianPrice: r.median_price === null ? null : Number(r.median_price),
      currency: r.currency,
      sampleSize: r.sample_size,
    }));
  }

  async item(key: string, region: 'IL' | 'US') {
    const { data, error } = await this.db.from('item_cache').select('display_title, category').eq('normalized_key', key).eq('region', region).maybeSingle();
    if (error) throw new Error(`item_cache: ${error.message}`);
    return data ? { title: (data.display_title as string | null) ?? null, category: data.category as string } : null;
  }

  async consume(i: Parameters<PriceCheckStore['consume']>[0]): Promise<ConsumeResult> {
    const { data, error } = await this.db.rpc('price_check_consume', {
      p_user: i.userId,
      p_device: i.deviceKey,
      p_key: i.key,
      p_region: i.region,
      p_condition: i.condition,
      p_asking: i.asking,
      p_verdict: i.verdict,
      p_free_limit: PRICE_CHECK_LIMITS.freePerDay,
      p_pro_limit: PRICE_CHECK_LIMITS.proPerDay,
      p_commit: i.commit,
    });
    if (error) throw new Error(`price_check_consume: ${error.message}`);
    const r = (data as { allowed: boolean; pro: boolean; used: number; day_limit: number; repeat: boolean }[])[0]!;
    return { allowed: r.allowed, pro: r.pro, used: r.used, limit: r.day_limit, repeat: r.repeat };
  }
}
