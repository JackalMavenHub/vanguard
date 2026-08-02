# CardGuard

A personal subscription tracker for a market with **no PSD2 / Open Banking**.

Plaid, TrueLayer and GoCardless do not cover Bosnia & Herzegovina, and no local
bank exposes a transaction API. So CardGuard does not try to read your bank.
It reconstructs your subscriptions from three derived sources:

| Source | Catches | Blind to |
|---|---|---|
| **Gmail API** (read-only) | anything that mails a receipt | vendors that mail nothing |
| **Bank statement CSV/XLS** | every card charge, including local | merchant names are noisy |
| **Wise API** (optional) | foreign-card charges, at settlement | your local Visa |

Used together they overlap enough to cover almost everything — which is why
every transaction carries a `dedupe_hash`, so the same charge arriving from two
sources collapses into one row.

---

## Layout

```
cardguard/
├── db/
│   ├── schema.sql              PostgreSQL / Supabase, with RLS
│   └── schema.sqlite.sql       local-only variant (smoke-tested)
├── docs/
│   ├── 01-gmail-oauth-setup.md Google Cloud config + query strategy
│   └── 02-roadmap.md           the $0 deployment checklist
├── ingest/parsers/
│   ├── normalize.js            amounts, dates, descriptors, dedupe hashing
│   ├── receipt-parser.js       receipt email → subscription candidate
│   ├── statement-parser.js     BiH bank CSV/XLS → transactions
│   ├── recurrence.js           transactions → "this is a subscription"
│   └── parsers.test.js         24 tests, `node --test`
├── data/
│   └── cancellation-guides.js  the cancellation knowledge base + templates
└── web/                        Vite + React 19 + Tailwind 4 + lucide-react
    └── src/CardGuardDashboard.jsx
```

## Quick start

```bash
node --test ingest/parsers/parsers.test.js   # 24 passing

cd web && npm install
npm run dev                                   # dashboard on :5173
npm run build:artifact                        # single self-contained HTML file
node scripts/visual-check.mjs                 # renders it, asserts no overflow
```

The dashboard is not a mock — its CSV dropzone imports the **same** parser
modules the Node pipeline uses, so dropping a real Raiffeisen or UniCredit
export on it genuinely finds your recurring charges, in the browser, with
nothing uploaded.

---

## Four decisions worth knowing

**Money is never a float.** Every amount is an integer in minor units
(fening/cent). Currency conversion happens once, at the edge, right before
formatting. BAM is hard-pegged to EUR at 1.95583 by the currency board, so the
EUR↔BAM leg needs no FX feed and is exact.

**Number formats are ambiguous, so we never guess from one token.** A single
mailbox mixes `1,234.56` from US SaaS receipts with `1.234,56` from local bank
exports — and `1.234` means different things in each. `parseAmount` decides from
the position of the *last* separator, which is unambiguous, rather than from a
locale guess.

**A subscription is an inference, not a fact.** Every one stores its
`confidence`, its `detected_by` source, and the transactions that produced it,
so a wrong guess can be explained and undone. Detection is deliberately
conservative: a false positive nags you about something that does not exist,
which destroys trust in the whole app faster than a missed subscription does.

**Cancellation difficulty is data, not prose.** The engine encodes *how much
friction to expect* alongside the link, because for the hard vendors the link
alone is a trap. That is what drives the UI: `self_serve` gets one prominent
button; `email_required` leads with the written-notice template instead.

## On leverage from Bosnia & Herzegovina

BiH is **not** in the EU/EEA, so the 14-day distance-selling withdrawal right
and the EU ODR platform do not extend to you automatically. Vendors know this.
What does apply:

- **GDPR Art. 3(1)** binds any controller *established* in the EU regardless of
  where you live. Spotify (SE), Adobe (IE) and Booking (NL) are all in scope, so
  an Art. 17 erasure request from Sarajevo is valid and carries a one-month
  statutory deadline. This is the strongest lever available, and why
  `eu_leverage` is a field on every guide.
- **Zakon o zaštiti potrošača u BiH** governs vendors doing business locally —
  useful against Telemach, m:tel and BH Telecom, far less so against US SaaS.
- **A Wise or Revolut virtual card can be frozen or deleted**, which is the
  reliable last resort when a vendor simply will not stop billing.
  `cardBlockViable` marks where that actually works.

## Security

- Gmail scope is `gmail.readonly` — a parser bug must never be able to delete
  mail.
- Refresh tokens are stored encrypted (`bytea` / `BLOB`), never in plaintext
  `.env`.
- RLS is enabled on every user-scoped table. The Supabase anon key is safe in
  the browser *only* because of that; verify it before deploying.
- `credentials.json`, `token.json` and `*.db` belong in `.gitignore`.
