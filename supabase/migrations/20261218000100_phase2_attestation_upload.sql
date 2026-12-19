-- Phase 2 (additive; the v1 schema migration stays verbatim): service-role RPCs used by
-- attestation-register and upload-url. All SECURITY DEFINER, revoked from public/anon/authenticated.

-- 1. Exact "max 3 upload URLs per scan_id" counter (spec §6.2 step 3).
create table public.upload_grants (
  id bigint generated always as identity primary key,
  scan_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  slot text not null check (slot in ('front','detail','label')),
  issued_at timestamptz not null default now()
);
create index upload_grants_scan_idx on public.upload_grants (scan_id);
alter table public.upload_grants enable row level security;
revoke all on public.upload_grants from anon, authenticated;

create or replace function public.grant_upload_url(p_user_id uuid, p_scan_id uuid, p_slot text, p_max int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  -- Serialise concurrent requests for the same scan so the count is exact.
  perform pg_advisory_xact_lock(hashtextextended(p_scan_id::text, 0));
  -- A scan_id belongs to whoever first asked for it.
  if exists (select 1 from upload_grants where scan_id = p_scan_id and user_id <> p_user_id) then
    return false;
  end if;
  select count(*) into n from upload_grants where scan_id = p_scan_id;
  if n >= p_max then
    return false;
  end if;
  insert into upload_grants (scan_id, user_id, slot) values (p_scan_id, p_user_id, p_slot);
  return true;
end $$;

-- 2. Nonce consumption bound to its purpose and (when issued to a user) to that user.
create or replace function public.consume_nonce_for(p_nonce text, p_purpose text, p_user_id uuid)
returns boolean language sql security definer set search_path = public as $$
  update attestation_nonces set used_at = now()
   where nonce = p_nonce and purpose = p_purpose
     and (user_id is null or user_id = p_user_id)
     and used_at is null and expires_at > now()
  returning true;
$$;

-- 3. Atomic device registration (spec §9.1). Trust never upgrades out of 'flagged'.
create or replace function public.register_device(
  p_device_key text,
  p_platform text,
  p_trust text,
  p_user_id uuid,
  p_key_id text,
  p_public_key_pem text,
  p_receipt bytea,
  p_free_consumed_bit boolean
) returns text language plpgsql security definer set search_path = public as $$
declare
  final_trust text;
begin
  insert into device_quotas (device_key, platform, trust, first_user_id, free_consumed_bit)
  values (p_device_key, p_platform, p_trust, p_user_id, p_free_consumed_bit)
  on conflict (device_key) do update set
    trust = case when device_quotas.trust = 'flagged' then 'flagged' else excluded.trust end,
    free_consumed_bit = coalesce(excluded.free_consumed_bit, device_quotas.free_consumed_bit),
    last_seen_at = now()
  returning trust into final_trust;

  if p_user_id is not null then
    insert into user_devices (user_id, device_key) values (p_user_id, p_device_key)
    on conflict (user_id, device_key) do update set last_seen = now();
  end if;

  if p_key_id is not null and p_public_key_pem is not null then
    insert into app_attest_keys (key_id, device_key, public_key_pem, receipt)
    values (p_key_id, p_device_key, p_public_key_pem, p_receipt)
    on conflict (key_id) do nothing;
  end if;

  return final_trust;
end $$;

-- 4. App Attest assertion replay protection: the counter only moves forward.
create or replace function public.record_assertion(p_key_id text, p_sign_count bigint)
returns boolean language sql security definer set search_path = public as $$
  update app_attest_keys set sign_count = p_sign_count
   where key_id = p_key_id and sign_count < p_sign_count
  returning true;
$$;

revoke all on function public.grant_upload_url, public.consume_nonce_for, public.register_device, public.record_assertion
  from public, anon, authenticated;
grant execute on function public.grant_upload_url, public.consume_nonce_for, public.register_device, public.record_assertion
  to service_role;

select cron.schedule('upload-grants-cleanup', '40 3 * * *',
  $$delete from public.upload_grants where issued_at < now() - interval '2 days'$$);
