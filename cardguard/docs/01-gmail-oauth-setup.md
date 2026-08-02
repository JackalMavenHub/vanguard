# Gmail API — OAuth2 setup for a single-user CardGuard install

This is the exact click-path plus the three gotchas that waste an afternoon if
you hit them cold. Everything here is free.

---

## 0. The one thing to know before you start

**Do not leave the OAuth app in "Testing" publishing status.**

Google expires refresh tokens after **7 days** for apps whose publishing status
is *Testing* and whose scopes are sensitive/restricted (`gmail.readonly` is
restricted). You will connect your mailbox, everything will work, and the
following week the sync dies with `invalid_grant`.

The fix for a personal, single-user app is to **publish to Production and simply
accept the "Google hasn't verified this app" interstitial**. Verification is only
required to let *strangers* through that screen. As the developer using your own
app on your own mailbox, you click *Advanced → Go to CardGuard (unsafe)* once and
your refresh token then lives indefinitely (until revoked or password change).

You do **not** need a Google Workspace account, a privacy policy URL, or a
security assessment for this path.

---

## 1. Create the Cloud project and enable the API

1. <https://console.cloud.google.com/> → project picker → **New Project**.
   Name: `cardguard`. No organisation needed on a personal account.
2. **APIs & Services → Library** → search **Gmail API** → **Enable**.
   Enable nothing else. Every extra API widens the blast radius of a leaked token.

## 2. Configure the OAuth consent screen

**APIs & Services → OAuth consent screen**

| Field | Value |
|---|---|
| User type | **External** (the only option without Workspace) |
| App name | `CardGuard` |
| User support email | your Gmail address |
| Developer contact | the same address |
| Authorised domains | *leave empty* — not needed for a loopback desktop client |

**Scopes** → *Add or remove scopes* → add exactly one:

```
https://www.googleapis.com/auth/gmail.readonly
```

Why not something narrower:

- `gmail.metadata` returns headers only — no body, so no amounts. Useless here.
- `gmail.modify` / full `mail.google.com` grant **write and delete**. A parser
  bug should never be able to destroy mail. Read-only is the correct blast radius.

**Test users** → add your own Gmail address (required while still in Testing).

**Publishing status** → **Publish app** → confirm. Status must read
*In production*. Ignore the verification prompt; you are not requesting
verification.

## 3. Create the OAuth client

**APIs & Services → Credentials → Create Credentials → OAuth client ID**

- Application type: **Desktop app** ← *not* "Web application".
  A Desktop client is issued a client secret that is explicitly designed to live
  on the user's machine, and it permits `http://127.0.0.1:<any-port>` loopback
  redirects with no pre-registration. That is exactly the local-first shape we
  want, and it avoids having to run a public HTTPS callback.
- Name: `cardguard-desktop`
- **Download JSON** → save as `credentials.json`, **and add it to `.gitignore`.**

## 4. Get a refresh token, once

```bash
npm i googleapis open
node ingest/gmail/authorize.js     # opens a browser, prints the refresh token
```

The flow must request both of these or you get an access token only:

```js
const url = oauth2Client.generateAuthUrl({
  access_type: 'offline',        // ← without this: no refresh_token, ever
  prompt: 'consent',             // ← without this: no refresh_token on re-auth
  scope: ['https://www.googleapis.com/auth/gmail.readonly'],
});
```

> **Gotcha 2.** Google returns a `refresh_token` *only on the first consent* for
> a given client+user pair. If you lose it, re-consent will hand you nothing back
> unless you pass `prompt: 'consent'` (or revoke the grant at
> <https://myaccount.google.com/permissions>).

Store the refresh token **encrypted**, never in plaintext `.env` if the machine
is shared — `users.gmail_refresh_token` is `bytea` for this reason. A libsodium
sealed box with the key in the OS keychain is the cheap correct answer.

---

## 5. The query strategy

Gmail's `q` parameter is the same syntax as the search box. Two constraints
shape the design:

- Very long `OR` chains get unreliable and are hard to debug.
- Every returned message costs a `messages.get` call against a **1,000,000
  quota-units/day** budget (a `get` is 5 units, a `list` is 5). Precision matters
  more than recall on the first pass.

So CardGuard runs **a small set of narrow queries** instead of one giant one, and
unions the message IDs.

### Tier 1 — known billing senders (highest precision)

```
from:(
  spotify.com OR netflix.com OR openai.com OR github.com OR
  amazonaws.com OR apple.com OR google.com OR adobe.com OR
  anthropic.com OR notion.so OR figma.com OR vercel.com OR
  wise.com OR paypal.com
)
subject:(receipt OR invoice OR payment OR subscription OR renewed OR renewal)
newer_than:13m -in:spam -in:trash
```

### Tier 2 — generic English receipt language

```
subject:(
  "your receipt" OR "payment received" OR "payment confirmation" OR
  "subscription renewed" OR "your invoice" OR "billing statement" OR
  "auto-renewal" OR "we've charged"
)
newer_than:13m -in:spam -in:trash -category:promotions
```

### Tier 3 — Bosnian / Croatian / Serbian, for local vendors and bank alerts

Local e-commerce and the banks themselves mail in BCS. These terms matter and
are the reason a generic English-only scanner misses half of a BiH mailbox:

```
subject:(
  račun OR racun OR faktura OR uplata OR naplata OR
  pretplata OR obnova OR "potvrda o plaćanju" OR "potvrda o placanju" OR
  "izvod" OR "obavijest o plaćanju"
)
newer_than:13m -in:spam -in:trash
```

> **Gotcha 3.** Gmail search is diacritic-insensitive in *most* cases but not
> reliably so for BCS. Always include both the diacritic and the ASCII-folded
> form (`račun` **and** `racun`, `plaćanju` **and** `placanju`). It costs one OR
> term and prevents silent misses.

### Tier 4 — bank transaction alerts (BiH)

```
from:(
  raiffeisenbank.ba OR unicredit.ba OR nlb.ba OR sparkasse.ba OR
  asabanka.ba OR procreditbank.ba OR addiko.ba
)
newer_than:13m -in:spam
```

### Incremental sync after the first run

The first sync is a full `messages.list` walk. Every run after that uses the
History API, which is dramatically cheaper:

```js
gmail.users.history.list({
  userId: 'me',
  startHistoryId: user.gmail_last_history_id,
  historyTypes: ['messageAdded'],
});
```

Persist the returned `historyId` to `users.gmail_last_history_id` **only after
the batch has been committed**, so a crash mid-import replays rather than skips.
If Gmail returns `404` the cursor is too old (>~30 days of inactivity) — fall
back to a dated full scan.

---

## 6. Quotas you will not hit, and the one you might

| Limit | Value | Realistic risk |
|---|---|---|
| Daily quota | 1,000,000 units | None — a full 13-month scan is ~15k units |
| Per-user rate | 250 units/sec | **Yes**, if you fetch without batching |

Fetch with a concurrency cap of ~10 and exponential backoff on `429` /
`403 rateLimitExceeded`. `ingest/gmail/scan.js` does this.
