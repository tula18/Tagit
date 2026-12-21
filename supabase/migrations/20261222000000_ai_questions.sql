-- AI-written questions (docs/AI_QUESTIONS.md, owner decision 2026-12-22).
-- 1. The exact question set a scan showed, with the identity it was written for: /scan-valuate prices this
--    set, whatever happens to the templates, the AI's wording or the item name in between.
alter table public.scans add column if not exists questions_json jsonb;

-- 2. First set that passed the checks for a model, reused by every later scan of it so the same item keeps
--    the same questions. `version` changes with the prompt. Service-role only, like item_cache.
create table public.item_questions (
  normalized_key text not null check (length(normalized_key) between 3 and 200),
  version text not null check (length(version) between 1 and 40),
  questions_json jsonb not null,
  created_at timestamptz not null default now(),
  primary key (normalized_key, version)
);
alter table public.item_questions enable row level security;
revoke all on public.item_questions from anon, authenticated;
grant select, insert, update, delete on public.item_questions to service_role;
