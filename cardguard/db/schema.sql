-- ============================================================================
-- CardGuard — PostgreSQL / Supabase schema
-- ----------------------------------------------------------------------------
-- Personal subscription tracker for a market with no PSD2 / Open Banking.
-- All ingestion is derived: Gmail receipts, bank CSV/XLS exports, Wise API.
--
-- Design rules enforced here:
--   1. Money is NEVER a float. Amounts are integer minor units (fening/cent).
--   2. Every transaction carries an idempotency hash so re-importing the same
--      statement or re-scanning the same mailbox cannot create duplicates.
--   3. Local currency is BAM, hard-pegged to EUR at 1.95583 (BiH currency
--      board). Card charges abroad settle in BAM after an issuer FX markup,
--      so we keep BOTH the original and the settled amount.
--   4. A subscription is an *inference*. It stores its confidence and the
--      evidence that produced it, so a wrong guess can be explained and undone.
-- ============================================================================

create extension if not exists "pgcrypto";
create extension if not exists "pg_trgm";   -- fuzzy merchant descriptor matching

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type card_kind as enum (
  'local_debit',      -- Raiffeisen / UniCredit / NLB / ASA debit
  'local_credit',
  'wise_card',        -- Wise multi-currency debit
  'virtual',          -- Revolut/Wise virtual, single-merchant burner
  'paypal',           -- PayPal balance acting as an instrument
  'other'
);

create type billing_interval as enum ('week', 'month', 'quarter', 'year', 'irregular');

create type subscription_status as enum (
  'trialing',
  'active',
  'price_hike',       -- amount increased vs baseline, user has not acknowledged
  'cancel_pending',   -- user started cancellation, not yet confirmed by a billing gap
  'cancelled',
  'paused',
  'dormant'           -- no charge in >2 intervals, probably dead
);

create type ingest_source as enum ('gmail', 'statement', 'wise', 'manual');

create type cancel_difficulty as enum (
  'self_serve',       -- 2 clicks in account settings
  'friction',         -- retention flow, surveys, "are you sure" gauntlet
  'email_required',   -- must contact support in writing
  'phone_required',   -- must call
  'impossible'        -- vendor-specific dark pattern; needs card-level block
);

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
-- On Supabase this row is 1:1 with auth.users. On self-hosted SQLite/Postgres
-- without GoTrue, auth_user_id stays null and id is generated locally.
-- ---------------------------------------------------------------------------
create table users (
  id                    uuid primary key default gen_random_uuid(),
  auth_user_id          uuid unique,                       -- references auth.users(id) on Supabase
  email                 citext not null unique,
  display_name          text,
  home_currency         char(3) not null default 'BAM',    -- reporting currency for burn rate
  timezone              text    not null default 'Europe/Sarajevo',
  locale                text    not null default 'bs-BA',

  -- Gmail sync state. The refresh token is encrypted at rest by the app layer
  -- (libsodium sealed box); the DB never sees plaintext. Column is bytea to
  -- make accidental logging of a readable token impossible.
  gmail_refresh_token   bytea,
  gmail_connected_email citext,
  gmail_last_history_id bigint,                            -- incremental sync cursor
  gmail_last_synced_at  timestamptz,

  wise_profile_id       text,
  wise_refresh_token    bytea,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- cards  — payment instruments, so burn rate can be sliced by "which plastic"
-- ---------------------------------------------------------------------------
create table cards (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,

  label          text not null,                    -- "Wise EUR", "Raiffeisen Visa"
  issuer         text,                             -- "Raiffeisen Bank BiH", "Wise"
  network        text check (network in ('visa','mastercard','amex','other')),
  last4          char(4),
  kind           card_kind not null default 'local_debit',

  -- Currency the card SETTLES in. A Wise card may settle EUR; a local Visa
  -- settles BAM and applies an FX markup on every foreign charge.
  settle_currency char(3) not null default 'BAM',
  fx_markup_bps   integer not null default 0,       -- issuer markup, basis points

  -- Free-text fingerprints that identify this card in statement exports,
  -- e.g. '****1234' or 'VISA 1234'. Used by the CSV importer to auto-route rows.
  statement_tokens text[] not null default '{}',

  is_active      boolean not null default true,
  archived_at    timestamptz,
  created_at     timestamptz not null default now(),

  constraint last4_numeric check (last4 is null or last4 ~ '^[0-9]{4}$')
);

create index cards_user_idx on cards(user_id) where is_active;

-- ---------------------------------------------------------------------------
-- merchant_aliases — the matching layer
-- ---------------------------------------------------------------------------
-- Bank descriptors are hostile: "SPOTIFY P0A1B2C3D4 STOCKHOLM SE",
-- "GOOGLE *YouTubePrem g.co/helppay#". This table maps noisy descriptors and
-- sender domains onto a stable merchant_key that everything else joins on.
-- ---------------------------------------------------------------------------
create table merchant_aliases (
  id            bigserial primary key,
  merchant_key  text not null,                     -- 'spotify', 'netflix', 'openai'
  pattern       text not null,                     -- regex or literal, case-insensitive
  pattern_kind  text not null default 'regex' check (pattern_kind in ('regex','literal','email_domain')),
  priority      integer not null default 100,      -- lower wins on ambiguity
  is_global     boolean not null default true,     -- shipped default vs user-authored
  user_id       uuid references users(id) on delete cascade,

  unique (merchant_key, pattern, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid))
);

create index merchant_aliases_key_idx on merchant_aliases(merchant_key);

-- ---------------------------------------------------------------------------
-- subscriptions — the inferred recurring charge
-- ---------------------------------------------------------------------------
create table subscriptions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references users(id) on delete cascade,
  card_id           uuid references cards(id) on delete set null,

  merchant_key      text not null,                 -- joins to cancellation_guides
  merchant_name     text not null,                 -- display name, may be user-edited
  plan_name         text,                          -- "Premium Duo", "Plus", "Pro"

  -- Current billing terms.
  amount_minor      bigint not null check (amount_minor >= 0),
  currency          char(3) not null,
  interval          billing_interval not null default 'month',
  interval_count    smallint not null default 1 check (interval_count > 0),

  -- Price-hike detection. baseline is the first observed amount; a divergence
  -- beyond a tolerance flips status to 'price_hike' and stamps the delta.
  baseline_amount_minor bigint,
  previous_amount_minor bigint,
  price_changed_at      timestamptz,

  status            subscription_status not null default 'active',

  -- Lifecycle dates.
  first_charged_at  date,
  last_charged_at   date,
  next_renewal_date date,
  trial_ends_at     date,
  cancel_requested_at timestamptz,
  cancelled_at        timestamptz,

  -- Provenance: how confident are we that this is real, and from what.
  detected_by       ingest_source not null default 'statement',
  confidence        numeric(3,2) not null default 0.50 check (confidence between 0 and 1),
  is_confirmed      boolean not null default false,   -- user said "yes this is real"

  notes             text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  -- One live subscription per merchant+card. Cancelled rows are exempt so
  -- history survives a resubscribe.
  constraint one_live_sub_per_merchant_card
    exclude (user_id with =, merchant_key with =, coalesce(card_id, '00000000-0000-0000-0000-000000000000'::uuid) with =)
    where (status not in ('cancelled', 'dormant'))
);

create index subs_user_status_idx   on subscriptions(user_id, status);
create index subs_next_renewal_idx  on subscriptions(user_id, next_renewal_date)
  where status in ('active','trialing','price_hike','cancel_pending');

-- Monthly-equivalent cost in minor units. Every interval normalises to a month
-- so burn rate is a single sum instead of an application-layer loop.
create or replace function monthly_equivalent_minor(
  p_amount bigint, p_interval billing_interval, p_count smallint
) returns bigint language sql immutable as $$
  select case p_interval
    when 'week'    then round(p_amount * 52.0 / 12.0 / p_count)
    when 'month'   then round(p_amount::numeric / p_count)
    when 'quarter' then round(p_amount::numeric / (3 * p_count))
    when 'year'    then round(p_amount::numeric / (12 * p_count))
    else p_amount
  end::bigint;
$$;

-- ---------------------------------------------------------------------------
-- transactions — the evidence
-- ---------------------------------------------------------------------------
create table transactions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references users(id) on delete cascade,
  card_id           uuid references cards(id) on delete set null,
  subscription_id   uuid references subscriptions(id) on delete set null,

  posted_date       date not null,
  description_raw   text not null,                 -- exactly as the bank wrote it
  merchant_key      text,                          -- resolved via merchant_aliases

  -- Settled amount, in the card's settle currency. Negative = money out.
  amount_minor      bigint not null,
  currency          char(3) not null,

  -- Original amount if the charge was foreign (Wise/local Visa abroad).
  original_amount_minor bigint,
  original_currency     char(3),
  fx_rate               numeric(18,8),

  source            ingest_source not null,
  source_ref        text,                          -- gmail message id, or file+row

  -- Idempotency. Same charge arriving from both Gmail and a CSV must collapse
  -- to one row: hash over (user, date, amount, normalised descriptor).
  dedupe_hash       text not null,

  created_at        timestamptz not null default now(),

  constraint transactions_dedupe_uniq unique (user_id, dedupe_hash)
);

create index tx_user_date_idx      on transactions(user_id, posted_date desc);
create index tx_subscription_idx   on transactions(subscription_id, posted_date desc);
create index tx_merchant_idx       on transactions(user_id, merchant_key, posted_date desc);
create index tx_desc_trgm_idx      on transactions using gin (description_raw gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- cancellation_guides — the Part 2 knowledge base, shipped as seed data
-- ---------------------------------------------------------------------------
create table cancellation_guides (
  merchant_key    text primary key,
  display_name    text not null,
  category        text,                            -- streaming, ai, dev, cloud, music
  homepage_url    text,

  cancel_url      text,                            -- deep link straight to the cancel screen
  manage_url      text,                            -- billing/plan page fallback
  difficulty      cancel_difficulty not null default 'self_serve',
  est_minutes     smallint,

  -- Ordered instructions: [{ "step": 1, "text": "...", "url": "..." }, ...]
  steps           jsonb not null default '[]'::jsonb,

  -- Written-notice template for email_required / phone_required vendors.
  email_template  text,
  support_email   text,
  support_phone   text,

  -- Vendor quirks that cost money if missed.
  gotchas         text[] not null default '{}',
  refund_policy   text,
  notice_period_days smallint not null default 0,

  -- EU/EEA consumer-law levers usable from BiH (distance-selling withdrawal,
  -- GDPR erasure as a nuclear option when a vendor stonewalls).
  eu_leverage     text,

  verified_at     date,
  updated_at      timestamptz not null default now()
);

create index guides_category_idx on cancellation_guides(category);

-- ---------------------------------------------------------------------------
-- ingestion_runs — audit trail, so a bad import can be traced and rolled back
-- ---------------------------------------------------------------------------
create table ingestion_runs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references users(id) on delete cascade,
  source         ingest_source not null,
  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  status         text not null default 'running' check (status in ('running','ok','partial','failed')),

  file_name      text,
  rows_seen      integer not null default 0,
  rows_imported  integer not null default 0,
  rows_duplicate integer not null default 0,
  subs_created   integer not null default 0,
  error_detail   text
);

create index runs_user_idx on ingestion_runs(user_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------------

-- Burn rate per card, normalised to a month, in the subscription's own currency.
create or replace view v_monthly_burn as
select
  s.user_id,
  s.card_id,
  s.currency,
  sum(monthly_equivalent_minor(s.amount_minor, s.interval, s.interval_count)) as monthly_minor,
  count(*) as sub_count
from subscriptions s
where s.status in ('active','trialing','price_hike','cancel_pending')
group by s.user_id, s.card_id, s.currency;

-- Everything renewing in the next 30 days, soonest first — drives the timeline.
create or replace view v_upcoming_renewals as
select
  s.id, s.user_id, s.merchant_key, s.merchant_name, s.plan_name,
  s.amount_minor, s.currency, s.next_renewal_date, s.status, s.card_id,
  (s.next_renewal_date - current_date) as days_until
from subscriptions s
where s.status in ('active','trialing','price_hike','cancel_pending')
  and s.next_renewal_date between current_date and current_date + 30
order by s.next_renewal_date;

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create trigger users_touch          before update on users
  for each row execute function touch_updated_at();
create trigger subscriptions_touch  before update on subscriptions
  for each row execute function touch_updated_at();
create trigger guides_touch         before update on cancellation_guides
  for each row execute function touch_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
-- Single-user app today, but RLS costs nothing now and prevents a catastrophic
-- data leak the day it becomes multi-user. cancellation_guides is public-read
-- reference data with no user column, so it is readable by any authenticated
-- session and writable by nobody but the service role.
-- ---------------------------------------------------------------------------
alter table users               enable row level security;
alter table cards               enable row level security;
alter table subscriptions       enable row level security;
alter table transactions        enable row level security;
alter table ingestion_runs      enable row level security;
alter table merchant_aliases    enable row level security;
alter table cancellation_guides enable row level security;

create policy users_self on users
  for all using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());

create policy cards_own on cards
  for all using (user_id in (select id from users where auth_user_id = auth.uid()))
  with check (user_id in (select id from users where auth_user_id = auth.uid()));

create policy subs_own on subscriptions
  for all using (user_id in (select id from users where auth_user_id = auth.uid()))
  with check (user_id in (select id from users where auth_user_id = auth.uid()));

create policy tx_own on transactions
  for all using (user_id in (select id from users where auth_user_id = auth.uid()))
  with check (user_id in (select id from users where auth_user_id = auth.uid()));

create policy runs_own on ingestion_runs
  for all using (user_id in (select id from users where auth_user_id = auth.uid()))
  with check (user_id in (select id from users where auth_user_id = auth.uid()));

create policy aliases_read on merchant_aliases
  for select using (is_global or user_id in (select id from users where auth_user_id = auth.uid()));

create policy aliases_write on merchant_aliases
  for all using (user_id in (select id from users where auth_user_id = auth.uid()))
  with check (user_id in (select id from users where auth_user_id = auth.uid()));

create policy guides_read on cancellation_guides
  for select using (true);
