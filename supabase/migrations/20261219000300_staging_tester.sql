-- Staging tester pass (owner decision 2026-12-19, ASSUMPTIONS.md). finalize_scan_valuation gains
-- p_tester: the server passes true ONLY for APP_ENV=staging accounts listed in STAGING_TESTER_EMAILS
-- (beta/prod refuse to start when that list is set). A tester scan is recorded (source 'tester', full
-- tier) without consuming any quota. Like every other RPC here it is service-role only.
drop function if exists public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint);

create function public.finalize_scan_valuation(
  p_scan uuid, p_user uuid, p_device_key text, p_allow_untrusted boolean,
  p_answers jsonb, p_comps jsonb, p_valuation jsonb, p_listing_copy jsonb, p_confidence smallint,
  p_tester boolean default false
) returns table(source text, tier text, charged boolean) language plpgsql security definer set search_path = public as $$
declare
  s scans%rowtype;
  v_source text;
  v_tier text;
begin
  select * into s from scans where id = p_scan and user_id = p_user for update;
  if not found then raise exception 'scan_not_found'; end if;
  if s.status not in ('awaiting_answers', 'complete') then raise exception 'scan_not_ready'; end if;

  if s.counted then
    v_source := s.quota_source; v_tier := s.scan_tier;
  elsif p_tester then
    v_source := 'tester'; v_tier := 'full';
  else
    select pk.source, pk.tier into v_source, v_tier from scan_quota_pick(p_user, coalesce(p_device_key, s.device_key), true, p_allow_untrusted) pk;
    if v_source is null then raise exception 'quota_exhausted'; end if;
  end if;

  update scans set
    status = 'complete',
    counted = true,
    quota_source = v_source,
    scan_tier = v_tier,
    answers_json = p_answers,
    comps_json = p_comps,
    valuation_json = p_valuation,
    listing_copy_json = p_listing_copy,
    confidence_score = p_confidence
   where id = p_scan;

  return query select v_source, v_tier, not s.counted and not p_tester;
end $$;

revoke all on function public.finalize_scan_valuation(uuid, uuid, text, boolean, jsonb, jsonb, jsonb, jsonb, smallint, boolean) from public, anon, authenticated;
