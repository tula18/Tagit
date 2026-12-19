-- LOCAL-ONLY seed (runs on `supabase start` / `supabase db reset`; never pushed by `supabase db push`).
-- Backing store for the dev-tools Edge Function's server-side Dev Menu toggles (spec §3.4.1).
-- Service-role only: RLS on, no policies, all privileges revoked from anon/authenticated.
create table if not exists public.dev_settings (
  id boolean primary key default true check (id),
  scenario text not null default 'default'
    check (scenario in ('default','low_confidence','unbranded','stock_photo','prohibited_item','stage_a_failure','photos_mismatch','label_mismatch','ad_no_fill')),
  latency_ms int not null default 250 check (latency_ms between 0 and 10000),
  ai_hard_failure boolean not null default false,
  attestation_tier text not null default 'strong' check (attestation_tier in ('strong','degraded','emulator')),
  ad_no_fill boolean not null default false,
  market_region text not null default 'IL' check (market_region in ('IL','US')),
  updated_at timestamptz not null default now()
);
alter table public.dev_settings enable row level security;
revoke all on public.dev_settings from anon, authenticated;
insert into public.dev_settings (id) values (true) on conflict (id) do nothing;

-- Dev emulation of the R2 24h lifecycle rule on temp-scans/ (spec §6.1). Storage forbids direct
-- DELETEs on storage.objects, so pg_cron calls dev-tools over pg_net, which deletes via the Storage API.
create extension if not exists pg_net with schema extensions;
select cron.schedule('dev-temp-scans-cleanup', '17 * * * *', $$
  select net.http_post(
    url := 'http://kong:8000/functions/v1/dev-tools',
    body := '{"action":"cleanup-temp-scans"}'::jsonb,
    headers := '{"content-type":"application/json"}'::jsonb
  )
$$);
