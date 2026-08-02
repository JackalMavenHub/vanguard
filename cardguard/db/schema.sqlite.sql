-- ============================================================================
-- CardGuard — SQLite schema (local-only / zero-infrastructure variant)
-- ----------------------------------------------------------------------------
-- Functionally equivalent to schema.sql. Differences forced by SQLite:
--
--   uuid            → TEXT, generated in the app (crypto.randomUUID())
--   enum            → TEXT + CHECK constraint
--   timestamptz     → TEXT holding ISO-8601 UTC ('2026-08-02T09:14:00Z')
--   jsonb / text[]  → TEXT holding JSON, read with json_extract()
--   RLS             → not available, and not needed: the file IS the boundary
--   EXCLUDE constr. → partial UNIQUE index (SQLite supports these)
--
-- Enable foreign keys on every connection — SQLite defaults them OFF:
--   PRAGMA foreign_keys = ON;
-- ============================================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id                    TEXT PRIMARY KEY,
  email                 TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name          TEXT,
  home_currency         TEXT NOT NULL DEFAULT 'BAM',
  timezone              TEXT NOT NULL DEFAULT 'Europe/Sarajevo',
  locale                TEXT NOT NULL DEFAULT 'bs-BA',

  gmail_refresh_token   BLOB,          -- encrypted by the app, never plaintext
  gmail_connected_email TEXT,
  gmail_last_history_id INTEGER,
  gmail_last_synced_at  TEXT,

  wise_profile_id       TEXT,
  wise_refresh_token    BLOB,

  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE cards (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label           TEXT NOT NULL,
  issuer          TEXT,
  network         TEXT CHECK (network IN ('visa','mastercard','amex','other')),
  last4           TEXT CHECK (last4 IS NULL OR (length(last4) = 4 AND last4 GLOB '[0-9][0-9][0-9][0-9]')),
  kind            TEXT NOT NULL DEFAULT 'local_debit'
                    CHECK (kind IN ('local_debit','local_credit','wise_card','virtual','paypal','other')),
  settle_currency TEXT NOT NULL DEFAULT 'BAM',
  fx_markup_bps   INTEGER NOT NULL DEFAULT 0,
  statement_tokens TEXT NOT NULL DEFAULT '[]',      -- JSON array
  is_active       INTEGER NOT NULL DEFAULT 1,
  archived_at     TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE INDEX cards_user_idx ON cards(user_id) WHERE is_active = 1;

CREATE TABLE merchant_aliases (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_key TEXT NOT NULL,
  pattern      TEXT NOT NULL,
  pattern_kind TEXT NOT NULL DEFAULT 'regex' CHECK (pattern_kind IN ('regex','literal','email_domain')),
  priority     INTEGER NOT NULL DEFAULT 100,
  is_global    INTEGER NOT NULL DEFAULT 1,
  user_id      TEXT REFERENCES users(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX merchant_aliases_uniq
  ON merchant_aliases(merchant_key, pattern, IFNULL(user_id, ''));
CREATE INDEX merchant_aliases_key_idx ON merchant_aliases(merchant_key);

CREATE TABLE subscriptions (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id               TEXT REFERENCES cards(id) ON DELETE SET NULL,

  merchant_key          TEXT NOT NULL,
  merchant_name         TEXT NOT NULL,
  plan_name             TEXT,

  amount_minor          INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency              TEXT NOT NULL,
  interval              TEXT NOT NULL DEFAULT 'month'
                          CHECK (interval IN ('week','month','quarter','year','irregular')),
  interval_count        INTEGER NOT NULL DEFAULT 1 CHECK (interval_count > 0),

  baseline_amount_minor INTEGER,
  previous_amount_minor INTEGER,
  price_changed_at      TEXT,

  status                TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('trialing','active','price_hike','cancel_pending',
                                            'cancelled','paused','dormant')),

  first_charged_at      TEXT,
  last_charged_at       TEXT,
  next_renewal_date     TEXT,
  trial_ends_at         TEXT,
  cancel_requested_at   TEXT,
  cancelled_at          TEXT,

  detected_by           TEXT NOT NULL DEFAULT 'statement'
                          CHECK (detected_by IN ('gmail','statement','wise','manual')),
  confidence            REAL NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
  is_confirmed          INTEGER NOT NULL DEFAULT 0,

  notes                 TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- The Postgres EXCLUDE constraint becomes a partial unique index: one LIVE
-- subscription per merchant+card, while cancelled history stays queryable.
CREATE UNIQUE INDEX subs_one_live_per_merchant_card
  ON subscriptions(user_id, merchant_key, IFNULL(card_id, ''))
  WHERE status NOT IN ('cancelled','dormant');

CREATE INDEX subs_user_status_idx  ON subscriptions(user_id, status);
CREATE INDEX subs_next_renewal_idx ON subscriptions(user_id, next_renewal_date)
  WHERE status IN ('active','trialing','price_hike','cancel_pending');

CREATE TABLE transactions (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id               TEXT REFERENCES cards(id) ON DELETE SET NULL,
  subscription_id       TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,

  posted_date           TEXT NOT NULL,               -- ISO date
  description_raw       TEXT NOT NULL,
  merchant_key          TEXT,

  amount_minor          INTEGER NOT NULL,            -- negative = money out
  currency              TEXT NOT NULL,

  original_amount_minor INTEGER,
  original_currency     TEXT,
  fx_rate               REAL,

  source                TEXT NOT NULL CHECK (source IN ('gmail','statement','wise','manual')),
  source_ref            TEXT,
  dedupe_hash           TEXT NOT NULL,

  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),

  UNIQUE (user_id, dedupe_hash)
);

CREATE INDEX tx_user_date_idx    ON transactions(user_id, posted_date DESC);
CREATE INDEX tx_subscription_idx ON transactions(subscription_id, posted_date DESC);
CREATE INDEX tx_merchant_idx     ON transactions(user_id, merchant_key, posted_date DESC);

CREATE TABLE cancellation_guides (
  merchant_key       TEXT PRIMARY KEY,
  display_name       TEXT NOT NULL,
  category           TEXT,
  homepage_url       TEXT,
  cancel_url         TEXT,
  manage_url         TEXT,
  difficulty         TEXT NOT NULL DEFAULT 'self_serve'
                       CHECK (difficulty IN ('self_serve','friction','email_required',
                                             'phone_required','impossible')),
  est_minutes        INTEGER,
  steps              TEXT NOT NULL DEFAULT '[]',     -- JSON array
  email_template     TEXT,
  support_email      TEXT,
  support_phone      TEXT,
  gotchas            TEXT NOT NULL DEFAULT '[]',     -- JSON array
  refund_policy      TEXT,
  notice_period_days INTEGER NOT NULL DEFAULT 0,
  eu_leverage        TEXT,
  verified_at        TEXT,
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE INDEX guides_category_idx ON cancellation_guides(category);

CREATE TABLE ingestion_runs (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source         TEXT NOT NULL CHECK (source IN ('gmail','statement','wise','manual')),
  started_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  finished_at    TEXT,
  status         TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','partial','failed')),
  file_name      TEXT,
  rows_seen      INTEGER NOT NULL DEFAULT 0,
  rows_imported  INTEGER NOT NULL DEFAULT 0,
  rows_duplicate INTEGER NOT NULL DEFAULT 0,
  subs_created   INTEGER NOT NULL DEFAULT 0,
  error_detail   TEXT
);

CREATE INDEX runs_user_idx ON ingestion_runs(user_id, started_at DESC);

-- ---------------------------------------------------------------------------
-- Views. The monthly-equivalent maths is inlined here because SQLite has no
-- user-defined SQL functions without a host-language binding.
-- ---------------------------------------------------------------------------
CREATE VIEW v_monthly_burn AS
SELECT
  user_id,
  card_id,
  currency,
  SUM(
    CAST(ROUND(
      CASE interval
        WHEN 'week'    THEN amount_minor * 52.0 / 12.0 / interval_count
        WHEN 'month'   THEN amount_minor * 1.0 / interval_count
        WHEN 'quarter' THEN amount_minor * 1.0 / (3 * interval_count)
        WHEN 'year'    THEN amount_minor * 1.0 / (12 * interval_count)
        ELSE amount_minor * 1.0
      END
    ) AS INTEGER)
  ) AS monthly_minor,
  COUNT(*) AS sub_count
FROM subscriptions
WHERE status IN ('active','trialing','price_hike','cancel_pending')
GROUP BY user_id, card_id, currency;

CREATE VIEW v_upcoming_renewals AS
SELECT
  id, user_id, merchant_key, merchant_name, plan_name,
  amount_minor, currency, next_renewal_date, status, card_id,
  CAST(julianday(next_renewal_date) - julianday('now','start of day') AS INTEGER) AS days_until
FROM subscriptions
WHERE status IN ('active','trialing','price_hike','cancel_pending')
  AND next_renewal_date BETWEEN date('now') AND date('now','+30 days')
ORDER BY next_renewal_date;

-- ---------------------------------------------------------------------------
-- updated_at triggers (SQLite has no BEFORE UPDATE ... SET, so AFTER + UPDATE)
-- ---------------------------------------------------------------------------
CREATE TRIGGER users_touch AFTER UPDATE ON users
BEGIN
  UPDATE users SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = NEW.id;
END;

CREATE TRIGGER subscriptions_touch AFTER UPDATE ON subscriptions
BEGIN
  UPDATE subscriptions SET updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = NEW.id;
END;
