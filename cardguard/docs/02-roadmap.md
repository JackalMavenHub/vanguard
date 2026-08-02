# Deploying CardGuard for $0

Five steps, no paid tier anywhere. Times assume you have Node 20+ installed and
have done this kind of thing before.

Everything below stays inside a free allowance:

| Piece | Free tier | What you'd actually use |
|---|---|---|
| Supabase | 500 MB DB, 2 projects | < 5 MB — a few thousand transaction rows |
| Vercel / Netlify | 100 GB bandwidth/mo | a single-user dashboard: negligible |
| Gmail API | 1,000,000 quota units/day | ~15k for a full 13-month backfill |
| GitHub Actions | 2,000 min/mo (private) | ~5 min/mo for a daily sync |
| Wise API | free, personal token | a handful of calls a day |

---

## Step 1 — Pick your storage, and get the schema in (15 min)

Two viable shapes. Choose by whether you want the dashboard reachable from your
phone.

**A. SQLite — simplest, local only.** The database is one file. Nothing to
provision, nothing to leak, no network. Right answer if you'll only ever open
this on the machine that holds the file.

```bash
git clone <your-repo> && cd cardguard
node --experimental-sqlite -e "
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync('cardguard.db');
  db.exec(require('fs').readFileSync('db/schema.sqlite.sql','utf8'));
  console.log('schema loaded');
"
echo "cardguard.db" >> .gitignore    # never commit your financial history
```

**B. Supabase — hosted Postgres, reachable from the phone.** Free project, no
card required.

```bash
# https://supabase.com/dashboard → New project (pick the EU-Central region;
# it is the closest to Sarajevo and keeps latency ~30 ms)
npx supabase link --project-ref <ref>
npx supabase db push          # applies db/schema.sql
```

The schema already has RLS enabled with owner-only policies on every user table.
Do not disable it "for now" — the anon key is public by design, and RLS is the
only thing standing between it and your transaction history.

Seed the cancellation knowledge base either way:

```bash
node scripts/seed-guides.js   # reads data/cancellation-guides.js → DB
```

## Step 2 — Connect Gmail (20 min, mostly waiting on Google)

Follow `docs/01-gmail-oauth-setup.md` exactly. The three things that will
otherwise cost you an afternoon:

1. **Publish the OAuth app to Production.** In *Testing* status Google expires
   refresh tokens after 7 days and your sync silently dies next week.
2. Create a **Desktop app** client, not a Web application client.
3. Request `access_type: 'offline'` **and** `prompt: 'consent'`, or you will
   never receive a refresh token.

```bash
npm i googleapis
node ingest/gmail/authorize.js      # one-time browser consent
node ingest/gmail/scan.js --since 13m
```

Start with a 13-month backfill. That is deliberately just over a year, so annual
subscriptions — the ones you have genuinely forgotten about, and the ones that
hurt most — show up with two data points instead of one.

## Step 3 — Import statements and let recurrence detection run (10 min)

Gmail only sees what mailed you a receipt. Local card charges and any vendor
that mails nothing are invisible to it, which is exactly why the CSV path
exists.

Export from e-banking as CSV (all six major BiH banks offer this; Raiffeisen and
UniCredit default to `;`-delimited with a preamble, which the parser handles).

```bash
node ingest/import-statement.js ~/Downloads/izvod-2026-08.csv --card raiff
```

Then reconcile:

```bash
node ingest/detect-recurring.js
```

`detectRecurring` is deliberately conservative — 2 charges make a candidate,
3 make it confident, and irregular grocery spend is rejected. Review what it
found and confirm the real ones; a subscription stays `is_confirmed = false`
until you say so.

> Run the parser tests any time you touch the ingest code — they cover the
> formatting traps (`1.234,56` vs `1,234.56`, `DD.MM.YYYY`, split
> Duguje/Potražuje columns, diacritic folding):
> ```bash
> node --test ingest/parsers/parsers.test.js
> ```

## Step 4 — Ship the dashboard (10 min)

```bash
cd web
npm install
npm run dev                  # http://localhost:5173
npm run build                # → web/dist
```

Deploy the static build. Either host's free tier is fine; neither needs a card:

```bash
npx vercel deploy --prod
# or
npx netlify deploy --prod --dir=dist
```

Set the Supabase env vars in the host's dashboard (**not** in the repo):

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key>
```

The anon key is safe to ship to the browser **only because RLS is on**. That is
the whole security model — verify it before you deploy, by querying with the
anon key while signed out and confirming you get zero rows.

For the offline/single-file build (what the artifact in this conversation is):

```bash
npm run build:artifact       # → dist/cardguard-artifact.html, no network at all
```

## Step 5 — Automate the sync, then stop thinking about it (10 min)

A tracker you have to remember to run is a tracker you stop running. Put it on a
schedule. GitHub Actions is free for this and needs no server:

```yaml
# .github/workflows/sync.yml
name: CardGuard sync
on:
  schedule:
    - cron: '0 4 * * *'      # 04:00 UTC daily — 05:00/06:00 Sarajevo
  workflow_dispatch:

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci
      - run: node ingest/gmail/scan.js --incremental
        env:
          GMAIL_CLIENT_ID:     ${{ secrets.GMAIL_CLIENT_ID }}
          GMAIL_CLIENT_SECRET: ${{ secrets.GMAIL_CLIENT_SECRET }}
          GMAIL_REFRESH_TOKEN: ${{ secrets.GMAIL_REFRESH_TOKEN }}
          SUPABASE_URL:        ${{ secrets.SUPABASE_URL }}
          SUPABASE_SERVICE_KEY:${{ secrets.SUPABASE_SERVICE_KEY }}
      - run: node ingest/detect-recurring.js
      - run: node scripts/notify-upcoming.js   # renewals inside 3 days
```

`--incremental` uses the History API cursor rather than re-listing the mailbox,
so a daily run costs a few hundred quota units instead of thousands.

**Two caveats worth knowing before you trust the schedule:**

- GitHub disables scheduled workflows on repos with no activity for 60 days.
  A monthly commit, or a `workflow_dispatch` run, keeps it alive.
- If you chose SQLite in Step 1 there is no shared database for Actions to write
  to. Either run the sync locally on a cron, or move to Supabase.

---

## What to build next, in the order that pays off

1. **Renewal alerts before the charge, not after.** The entire value of the app
   is arriving 3 days early. `notify-upcoming.js` → email or Telegram bot.
2. **Wise webhook** instead of polling, so foreign-card charges land the moment
   they settle rather than the next morning.
3. **Trial-end tracking.** `trial_ends_at` is already in the schema; a trial you
   forget converts silently and is the most expensive failure mode there is.
4. **Confirm-or-reject queue** for low-confidence detections, which is what
   makes recurrence detection improve rather than just accumulate noise.
