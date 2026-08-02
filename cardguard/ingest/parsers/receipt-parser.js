/**
 * Receipt email → structured subscription candidate.
 *
 * Input is the decoded text of one Gmail message (plus a few headers). Output is
 * a candidate record with a confidence score. Nothing here writes to the
 * database — the caller decides what to persist, which keeps this file pure and
 * trivially unit-testable.
 *
 * Strategy, in order of reliability:
 *   1. Sender domain → merchant. Nearly always correct, so it is tried first.
 *   2. Explicit total lines ("Total", "Amount charged", "Iznos") — these carry
 *      the real number, as opposed to a plan price mentioned in marketing copy.
 *   3. Bare currency amounts anywhere in the body, largest wins, as a fallback.
 *
 * Each step that fires adds to confidence; the caller can threshold on it.
 */

import { parseAmount, parseDate, detectCurrency, normalizeDescriptor } from './normalize.js';

/**
 * Sender domain → stable merchant key. Extend freely; unknown domains fall back
 * to the registrable part of the domain, which is right often enough to be
 * useful and is always visible to the user for correction.
 */
export const SENDER_MERCHANTS = {
  'spotify.com': 'spotify',
  'netflix.com': 'netflix',
  'openai.com': 'openai',
  'anthropic.com': 'anthropic',
  'github.com': 'github',
  'amazonaws.com': 'aws',
  'apple.com': 'apple',
  'itunes.com': 'apple',
  'google.com': 'google',
  'youtube.com': 'youtube',
  'adobe.com': 'adobe',
  'notion.so': 'notion',
  'figma.com': 'figma',
  'vercel.com': 'vercel',
  'jetbrains.com': 'jetbrains',
  'dropbox.com': 'dropbox',
  'linkedin.com': 'linkedin',
  'wise.com': 'wise',
  'paypal.com': 'paypal',
};

/**
 * Total-line labels, English + BCS. Ordered: the most specific label wins, so
 * "Amount charged" beats a generic "Total" appearing earlier in an invoice.
 */
const TOTAL_LABELS = [
  { re: /(?:amount\s+charged|charged\s+to\s+your|you\s+(?:were|are)\s+charged)\D{0,20}([\d.,]+)/i, w: 0.40 },
  { re: /(?:order\s+total|grand\s+total|total\s+due|total\s+paid)\D{0,20}([\d.,]+)/i, w: 0.35 },
  { re: /(?:ukupno\s*za\s*(?:pla(?:ć|c)anje|uplatu)|ukupan\s+iznos)\D{0,20}([\d.,]+)/i, w: 0.35 },
  { re: /(?:iznos|ukupno)\s*[:\-]?\s*([\d.,]+)/i, w: 0.30 },
  { re: /\btotal\b\D{0,20}([\d.,]+)/i, w: 0.25 },
];

/** Interval cues. Explicit "/month" style beats a prose mention. */
/**
 * Note on the `\b` placement: alternatives that begin with "/" must NOT sit
 * behind a leading \b. In "€10.99 / month" the character before the slash is a
 * space, and space→slash is not a word boundary, so a wrapping \b(...)\b makes
 * the whole group fail to match. Each alternative carries its own anchoring.
 */
const INTERVAL_CUES = [
  { re: /(?:\b(?:per\s+month|monthly|mjese(?:č|c)no|mjesecna)\b|\/\s*mo(?:nth)?\b)/i,   interval: 'month',   count: 1, w: 0.25 },
  { re: /(?:\b(?:per\s+year|annual(?:ly)?|yearly|godi(?:š|s)nje)\b|\/\s*(?:yr|year)\b)/i, interval: 'year',    count: 1, w: 0.25 },
  { re: /(?:\b(?:per\s+week|weekly|sedmi(?:č|c)no)\b|\/\s*(?:wk|week)\b)/i,             interval: 'week',    count: 1, w: 0.20 },
  { re: /\b(?:quarterly|every\s+3\s+months|kvartalno)\b/i,                              interval: 'quarter', count: 1, w: 0.20 },
  { re: /\bevery\s+(\d{1,2})\s+months?\b/i,                                             interval: 'month', dynamic: true, w: 0.20 },
];

const NEXT_BILL_CUES = [
  /next\s+(?:billing|payment|charge|renewal)\s*(?:date)?\s*[:\-]?\s*([^\n,;]{6,30})/i,
  /(?:renews|will\s+renew|auto[- ]renews)\s+on\s+([^\n,;]{6,30})/i,
  /sljede(?:ć|c)a\s+naplata\s*[:\-]?\s*([^\n,;]{6,30})/i,
];

const CANCEL_CUES = /\b(?:cancell?ed|cancellation\s+confirm|your\s+subscription\s+has\s+ended|otkazan[ao]?)\b/i;
const TRIAL_CUES  = /\b(?:free\s+trial|trial\s+(?:ends|period)|probni\s+period)\b/i;

/**
 * @typedef {Object} ReceiptCandidate
 * @property {string|null} merchantKey
 * @property {string}      merchantName
 * @property {number|null} amountMinor
 * @property {string|null} currency
 * @property {'week'|'month'|'quarter'|'year'|'irregular'|null} interval
 * @property {number}      intervalCount
 * @property {string|null} chargedOn      ISO date
 * @property {string|null} nextRenewalDate
 * @property {boolean}     isCancellation
 * @property {boolean}     isTrial
 * @property {number}      confidence     0..1
 * @property {string[]}    evidence       why we believe this
 */

/**
 * @param {Object} msg
 * @param {string} msg.from     raw From header, e.g. "Spotify <no-reply@spotify.com>"
 * @param {string} msg.subject
 * @param {string} msg.body     decoded text/plain (or HTML stripped to text)
 * @param {string} msg.date     RFC2822 Date header
 * @param {string} [msg.id]     Gmail message id, carried through as source_ref
 * @returns {ReceiptCandidate}
 */
export function parseReceipt(msg) {
  const body = stripHtml(msg.body ?? '');
  const subject = msg.subject ?? '';
  const haystack = `${subject}\n${body}`;
  const evidence = [];
  let confidence = 0;

  // ---- 1. Merchant, from the sender domain -------------------------------
  const domain = extractDomain(msg.from);
  let merchantKey = null;
  let merchantName = null;

  if (domain) {
    for (const [d, key] of Object.entries(SENDER_MERCHANTS)) {
      if (domain === d || domain.endsWith(`.${d}`)) { merchantKey = key; break; }
    }
    if (merchantKey) {
      confidence += 0.35;
      evidence.push(`sender domain ${domain} → ${merchantKey}`);
    } else {
      merchantKey = registrableName(domain);
      confidence += 0.15;
      evidence.push(`sender domain ${domain} → inferred ${merchantKey}`);
    }
    merchantName = displayNameFrom(msg.from) || titleCase(merchantKey);
  }

  // ---- 2. Amount, from an explicit total line ----------------------------
  let amountMinor = null;
  let currency = detectCurrency(haystack);

  for (const { re, w } of TOTAL_LABELS) {
    const m = haystack.match(re);
    if (!m) continue;
    // Re-read a window around the match so the currency symbol adjacent to the
    // number is available to parseAmount, not just the bare digits.
    const window = haystack.slice(Math.max(0, m.index - 12), m.index + m[0].length + 12);
    const parsed = parseAmount(window, currency);
    if (parsed && parsed.amountMinor !== 0) {
      amountMinor = Math.abs(parsed.amountMinor);
      currency = parsed.currency ?? currency;
      confidence += w;
      evidence.push(`total line "${m[0].trim().slice(0, 40)}"`);
      break;
    }
  }

  // ---- 3. Fallback: the largest currency-adjacent number in the body -----
  if (amountMinor == null) {
    const found = [...haystack.matchAll(/(?:[$€£]|\bKM\b|\b(?:USD|EUR|BAM|GBP)\b)\s*[\d.,]+|[\d.,]+\s*(?:[$€£]|\bKM\b|\b(?:USD|EUR|BAM|GBP)\b)/g)]
      .map((m) => parseAmount(m[0], currency))
      .filter((p) => p && p.amountMinor !== 0);
    if (found.length) {
      const best = found.reduce((a, b) => (Math.abs(b.amountMinor) > Math.abs(a.amountMinor) ? b : a));
      amountMinor = Math.abs(best.amountMinor);
      currency = best.currency ?? currency;
      confidence += 0.15;
      evidence.push('largest currency amount in body (weak)');
    }
  }

  // ---- 4. Billing interval ----------------------------------------------
  let interval = null;
  let intervalCount = 1;
  for (const cue of INTERVAL_CUES) {
    const m = haystack.match(cue.re);
    if (!m) continue;
    interval = cue.interval;
    if (cue.dynamic && m[1]) intervalCount = Number(m[1]) || 1;
    confidence += cue.w;
    evidence.push(`interval cue "${m[0].trim()}"`);
    break;
  }

  // ---- 5. Dates ----------------------------------------------------------
  const chargedOn = parseDate(msg.date, { preferDayFirst: false });

  let nextRenewalDate = null;
  for (const re of NEXT_BILL_CUES) {
    const m = haystack.match(re);
    if (!m) continue;
    nextRenewalDate = parseDate(m[1]);
    if (nextRenewalDate) {
      confidence += 0.10;
      evidence.push(`next-bill cue "${m[1].trim().slice(0, 30)}"`);
      break;
    }
  }
  // If the vendor stated an interval but no explicit next date, project one.
  if (!nextRenewalDate && chargedOn && interval) {
    nextRenewalDate = addInterval(chargedOn, interval, intervalCount);
    evidence.push('next renewal projected from interval');
  }

  return {
    merchantKey,
    merchantName: merchantName ?? 'Unknown',
    amountMinor,
    currency: currency ?? null,
    interval,
    intervalCount,
    chargedOn,
    nextRenewalDate,
    isCancellation: CANCEL_CUES.test(haystack),
    isTrial: TRIAL_CUES.test(haystack),
    confidence: Math.min(1, Number(confidence.toFixed(2))),
    evidence,
    sourceRef: msg.id ?? null,
    descriptor: normalizeDescriptor(`${merchantName ?? ''} ${subject}`),
  };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function stripHtml(s) {
  return String(s)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&(?:quot|#34);/gi, '"')
    .replace(/&(?:lt|#60);/gi, '<')
    .replace(/&(?:gt|#62);/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n');
}

function extractDomain(from) {
  const m = String(from ?? '').match(/[<\s]?([^\s<>@]+)@([^\s<>]+?)>?\s*$/);
  return m ? m[2].toLowerCase().replace(/\.$/, '') : null;
}

function displayNameFrom(from) {
  const m = String(from ?? '').match(/^\s*"?([^"<]+?)"?\s*</);
  return m ? m[1].trim() : null;
}

/** "billing.mail.spotify.com" → "spotify" */
function registrableName(domain) {
  const parts = domain.split('.').filter(Boolean);
  const twoLevelTld = /^(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(parts.slice(-2).join('.'));
  const idx = twoLevelTld ? parts.length - 3 : parts.length - 2;
  return (parts[idx] ?? parts[0] ?? 'unknown').toLowerCase();
}

const titleCase = (s) => String(s).replace(/(^|[\s-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

export function addInterval(isoDate, interval, count = 1) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  const n = Math.max(1, count);
  if (interval === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else if (interval === 'month') d.setUTCMonth(d.getUTCMonth() + n);
  else if (interval === 'quarter') d.setUTCMonth(d.getUTCMonth() + 3 * n);
  else if (interval === 'year') d.setUTCFullYear(d.getUTCFullYear() + n);
  else return null;
  return d.toISOString().slice(0, 10);
}
