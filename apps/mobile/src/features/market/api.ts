/** Market data access: Edge Functions for feed/publish/renew/report, RLS-guarded tables + RPCs for the rest. */
import type { FeedListing, ListingDetail, ListingPublishRequest, ListingPublishResponse, MarketFeedResponse, MyListing, ReportCategory } from '@tagit/shared/schemas';

import { callFunction } from '@/lib/api';
import { getSupabase } from '@/lib/supabase';

import type { VaultItem } from './marketLogic';

export type { FeedListing, ListingDetail, MyListing };

export function fetchFeed(q: { lat: number; lng: number; radiusKm: number; category: string | null; q: string; offset: number }): Promise<MarketFeedResponse> {
  return callFunction<MarketFeedResponse>('market-feed', {
    lat: q.lat,
    lng: q.lng,
    radius_km: q.radiusKm,
    offset: q.offset,
    ...(q.category ? { category: q.category } : {}),
    ...(q.q.trim() ? { q: q.q.trim() } : {}),
  });
}

export async function fetchListing(id: string, at: { lat: number; lng: number } | null): Promise<ListingDetail> {
  return (
    await callFunction<{ listing: ListingDetail }>('market-feed', {
      listing_id: id,
      ...(at ?? {}),
    })
  ).listing;
}

export async function fetchMyListings(): Promise<MyListing[]> {
  return (await callFunction<{ listings: MyListing[] }>('market-feed', { mine: true })).listings;
}

export function publishListing(body: ListingPublishRequest): Promise<ListingPublishResponse> {
  return callFunction<ListingPublishResponse>('listing-publish', body, {
    attest: true,
  });
}

export function renewListing(listingId: string): Promise<{ listingId: string; expiresAt: string }> {
  return callFunction('listing-renew', { listing_id: listingId });
}

export function reportListing(listingId: string, category: ReportCategory, note: string): Promise<{ received: true }> {
  return callFunction(
    'listing-report',
    {
      listing_id: listingId,
      category,
      ...(note.trim() ? { note: note.trim() } : {}),
    },
    { attest: true },
  );
}

async function uid(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('no session');
  return id;
}

export async function markSold(listingId: string, price: number): Promise<void> {
  const { error } = await getSupabase().from('listings').update({ status: 'sold', sold_price: price }).eq('id', listingId);
  if (error) throw new Error(error.message);
}

export async function blockUser(userId: string): Promise<void> {
  const { error } = await getSupabase()
    .from('blocks')
    .insert({ blocker_id: await uid(), blocked_id: userId });
  if (error && error.code !== '23505') throw new Error(error.message);
}

export interface SellerCard {
  displayName: string | null;
  city: string | null;
  memberSince: string;
  hasWhatsapp: boolean;
}

export async function sellerCard(userId: string): Promise<SellerCard | null> {
  const { data, error } = await getSupabase().rpc('get_seller_card', {
    p_seller: userId,
  });
  if (error) throw new Error(error.message);
  const r = (
    data as {
      display_name: string | null;
      city: string | null;
      member_since: string;
      has_whatsapp: boolean;
    }[]
  )[0];
  return r
    ? {
        displayName: r.display_name,
        city: r.city,
        memberSince: r.member_since,
        hasWhatsapp: r.has_whatsapp,
      }
    : null;
}

/** Logged + rate-limited (20/24h) server-side; throws 'blocked' / 'rate_limited' / 'listing_unavailable'. */
export async function revealPhone(listingId: string): Promise<string | null> {
  const { data, error } = await getSupabase().rpc('reveal_seller_phone', {
    p_listing: listingId,
  });
  if (error) throw new Error(error.message);
  return (data as string | null) ?? null;
}

export async function saveWhatsapp(e164: string | null): Promise<void> {
  const { error } = await getSupabase()
    .from('profiles')
    .update({ whatsapp_e164: e164 })
    .eq('id', await uid());
  if (error) throw new Error(error.message);
}

export async function myWhatsapp(): Promise<string | null> {
  const { data } = await getSupabase()
    .from('profiles')
    .select('whatsapp_e164')
    .eq('id', await uid())
    .maybeSingle();
  return (data?.whatsapp_e164 as string | null) ?? null;
}

/** Saved Items = completed scans in the vault, valued at their snapshot fair price. */
export async function fetchVault(): Promise<
  (VaultItem & {
    currency: 'ILS' | 'USD';
    condition: string | null;
    scanId: string;
    listed: boolean;
  })[]
> {
  const sb = getSupabase();
  const id = await uid();
  const [{ data: scans, error }, { data: listed }] = await Promise.all([
    sb
      .from('scans')
      .select('id, stage_a_json, valuation_json, listing_copy_json, currency, created_at')
      .eq('user_id', id)
      .eq('in_vault', true)
      .eq('status', 'complete')
      .order('created_at', { ascending: false }),
    sb.from('listings').select('scan_id').eq('user_id', id).eq('status', 'active'),
  ]);
  if (error) throw new Error(error.message);
  const live = new Set((listed ?? []).map((l) => l.scan_id as string));
  return (scans ?? []).map((s) => {
    const a = (s.stage_a_json ?? {}) as {
      brand?: string | null;
      model?: string | null;
    };
    const v = (s.valuation_json ?? {}) as {
      fairPrice?: number;
      effectiveCondition?: string;
      status?: string;
    };
    const copy = (s.listing_copy_json ?? {}) as {
      title?: { en?: string; he?: string };
    };
    return {
      id: s.id as string,
      scanId: s.id as string,
      title: copy.title?.en ?? [a.brand, a.model].filter(Boolean).join(' ') ?? '—',
      value: Number(v.fairPrice ?? 0),
      // No used-market prices at scan time: show "No estimate", never ₪0.
      noEstimate: v.status === 'insufficient_comps',
      createdAt: s.created_at as string,
      currency: s.currency as 'ILS' | 'USD',
      condition: v.effectiveCondition ?? null,
      listed: live.has(s.id as string),
    };
  });
}

// ── Chat (text-only, RLS: participants only, blocked pairs can't post) ─────────────────────────

export interface ChatMessage {
  id: number;
  thread_id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

export async function openThread(listingId: string, sellerId: string): Promise<string> {
  const sb = getSupabase();
  const me = await uid();
  const { data: existing } = await sb.from('market_threads').select('id').eq('listing_id', listingId).eq('buyer_id', me).maybeSingle();
  if (existing) return existing.id as string;
  const { data, error } = await sb.from('market_threads').insert({ listing_id: listingId, buyer_id: me, seller_id: sellerId }).select('id').single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export async function threadInfo(threadId: string) {
  const { data, error } = await getSupabase().from('market_threads').select('id, listing_id, buyer_id, seller_id').eq('id', threadId).single();
  if (error) throw new Error(error.message);
  return data as {
    id: string;
    listing_id: string;
    buyer_id: string;
    seller_id: string;
  };
}

export async function fetchMessages(threadId: string): Promise<ChatMessage[]> {
  const { data, error } = await getSupabase().from('market_messages').select('id, thread_id, sender_id, body, created_at').eq('thread_id', threadId).order('id').limit(300);
  if (error) throw new Error(error.message);
  return (data ?? []) as ChatMessage[];
}

export async function sendMessage(threadId: string, body: string): Promise<ChatMessage> {
  const { data, error } = await getSupabase()
    .from('market_messages')
    .insert({ thread_id: threadId, sender_id: await uid(), body })
    .select('id, thread_id, sender_id, body, created_at')
    .single();
  if (error) throw new Error(error.code === '42501' ? 'blocked' : error.message);
  // Push the other side (best effort; console adapter in dev).
  void callFunction('chat-notify', { message_id: data.id }).catch(() => undefined);
  return data as ChatMessage;
}

/** Realtime inserts for one thread; returns an unsubscribe. */
export function subscribeMessages(threadId: string, onMessage: (m: ChatMessage) => void): () => void {
  const sb = getSupabase();
  const ch = sb
    .channel(`thread:${threadId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'market_messages',
        filter: `thread_id=eq.${threadId}`,
      },
      (p) => onMessage(p.new as ChatMessage),
    )
    .subscribe();
  return () => void sb.removeChannel(ch);
}

export async function currentUserId(): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  return data.session?.user.id ?? null;
}

export async function accountCreatedAt(): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  return data.session?.user.created_at ?? null;
}
