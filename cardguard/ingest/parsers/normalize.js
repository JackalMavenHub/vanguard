/**
 * Shared normalisation primitives.
 *
 * Everything that turns messy human text into a canonical value lives here so
 * the email parser and the statement parser cannot drift apart in how they read
 * a number or a date.
 *
 * The hard problem in this market is that a single mailbox mixes:
 *   - US formatting from SaaS receipts        →  "$12.99"  /  "1,234.56"
 *   - EU formatting from local bank exports   →  "1.234,56 KM"
 * Those two are ambiguous against each other ("1.234" is 1234 in one and 1.234
 * in the other), so we never guess from a single token — we decide from the
 * position of the LAST separator, which is unambiguous.
 */

/** BAM is hard-pegged to EUR by the BiH currency board. Not a market rate. */
export const BAM_PER_EUR = 1.95583;

const CURRENCY_SYMBOLS = {
  '$': 'USD', '€': 'EUR', '£': 'GBP', '₺': 'TRY', '₹': 'INR', 'KM': 'BAM',
};

const CURRENCY_WORDS = {
  usd: 'USD', dollars: 'USD', dollar: 'USD',
  eur: 'EUR', euro: 'EUR', euros: 'EUR',
  bam: 'BAM', km: 'BAM', km_: 'BAM', maraka: 'BAM', maraka_: 'BAM',
  gbp: 'GBP', chf: 'CHF', hrk: 'HRK', rsd: 'RSD',
};

/** Minor-unit exponent. Every currency CardGuard touches is 2 except JPY. */
const MINOR_EXPONENT = { JPY: 0, KRW: 0 };

export function minorUnits(currency) {
  return MINOR_EXPONENT[currency] ?? 2;
}

/**
 * Parse a human-written amount into integer minor units.
 *
 * Decides the decimal separator by looking at the LAST '.' or ',' in the
 * string: if it is followed by exactly 2 digits (or 1) and is the final
 * separator, it is the decimal mark; everything else is a thousands grouper.
 * This resolves "1.234,56" → 123456 and "1,234.56" → 123456 without needing
 * to know the locale up front.
 *
 * @param {string} raw     e.g. "1.234,56 KM", "-$12.99", "12,99 EUR", "(4.50)"
 * @param {string} [fallbackCurrency]
 * @returns {{ amountMinor: number, currency: string|null, isCredit: boolean } | null}
 */
export function parseAmount(raw, fallbackCurrency = null) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;

  // Accounting negatives: (4.50) means -4.50
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }

  const currency = detectCurrency(s) ?? fallbackCurrency;

  if (/^-/.test(s) || /-\s*$/.test(s)) negative = true;

  // Keep digits and separators only.
  const numeric = s.replace(/[^\d.,]/g, '');
  if (!/\d/.test(numeric)) return null;

  const lastDot = numeric.lastIndexOf('.');
  const lastComma = numeric.lastIndexOf(',');
  const lastSep = Math.max(lastDot, lastComma);

  let intPart, fracPart = '';
  if (lastSep === -1) {
    intPart = numeric;
  } else {
    const tail = numeric.slice(lastSep + 1);
    // A trailing group of exactly 3 digits is a thousands group, not decimals:
    // "1.234" → 1234. One or two trailing digits → decimals: "12,9" → 12.90
    if (/^\d{3}$/.test(tail)) {
      intPart = numeric.replace(/[.,]/g, '');
    } else if (/^\d{1,2}$/.test(tail)) {
      intPart = numeric.slice(0, lastSep).replace(/[.,]/g, '');
      fracPart = tail;
    } else {
      intPart = numeric.replace(/[.,]/g, '');
    }
  }

  const exp = minorUnits(currency ?? 'EUR');
  const frac = (fracPart + '0'.repeat(exp)).slice(0, exp);
  const amountMinor = Number(intPart || '0') * 10 ** exp + Number(frac || '0');
  if (!Number.isFinite(amountMinor)) return null;

  return {
    amountMinor: negative ? -amountMinor : amountMinor,
    currency,
    isCredit: !negative,
  };
}

/** Pull a currency code out of free text. Symbol first, then ISO word. */
export function detectCurrency(text) {
  if (!text) return null;
  const s = String(text);

  // "KM" must be matched before generic word scan; it is a suffix in BiH.
  if (/\bKM\b/.test(s) || /\bkonvertibiln/i.test(s)) return 'BAM';
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (sym !== 'KM' && s.includes(sym)) return code;
  }
  const word = s.match(/\b([A-Z]{3})\b/);
  if (word && CURRENCY_WORDS[word[1].toLowerCase()]) return CURRENCY_WORDS[word[1].toLowerCase()];
  if (word && /^(USD|EUR|BAM|GBP|CHF|HRK|RSD|SEK|NOK|DKK|PLN|CZK|TRY|CAD|AUD)$/.test(word[1])) {
    return word[1];
  }
  return null;
}

/**
 * Parse a date in any of the formats CardGuard actually encounters.
 * BiH bank exports are DD.MM.YYYY; SaaS receipts are ISO or "January 5, 2026".
 *
 * @returns {string|null} ISO date, YYYY-MM-DD
 */
export function parseDate(raw, { preferDayFirst = true } = {}) {
  if (!raw) return null;
  const s = String(raw).trim();

  // ISO first — unambiguous.
  const iso = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // DD.MM.YYYY or DD.MM.YYYY. (trailing dot is normal in BCS)
  const dotted = s.match(/\b(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?/);
  if (dotted) return ymd(dotted[3], dotted[2], dotted[1]);

  // DD/MM/YYYY vs MM/DD/YYYY — genuinely ambiguous, resolved by preference
  // unless one component is > 12, which settles it.
  const slashed = s.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/);
  if (slashed) {
    let [, a, b, y] = slashed;
    if (y.length === 2) y = String(2000 + Number(y));
    const A = Number(a), B = Number(b);
    if (A > 12) return ymd(y, b, a);
    if (B > 12) return ymd(y, a, b);
    return preferDayFirst ? ymd(y, b, a) : ymd(y, a, b);
  }

  // "January 5, 2026" / "5 Jan 2026"
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);

  return null;
}

const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * Reduce a bank descriptor to a comparable key.
 * "SPOTIFY P0A1B2C3D4 STOCKHOLM SE 12.09." → "spotify stockholm se"
 * Strips the per-charge reference codes that would otherwise defeat grouping.
 */
export function normalizeDescriptor(raw) {
  if (!raw) return '';
  return String(raw)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')  // č → c, ć → c, ž → z
    // Reference blobs only — a long token is a code when it MIXES letters and
    // digits. A purely alphabetic word of any length is a real word
    // ("stockholm", "placanje") and must survive.
    .replace(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{6,}\b/g, ' ')
    .replace(/\b\d{1,2}[.\/]\d{1,2}([.\/]\d{2,4})?\.?\b/g, ' ')
    .replace(/[*#|]+/g, ' ')
    // Payment boilerplate, stem-matched so Bosnian inflections are covered
    // ("kartica", "karticom", "kartice" all go).
    .replace(/\b(?:pos|kartic\w*|placanj\w*|transakcij\w*|trans|purchase|payment|card|www|com|https?)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b\d{3,}\b/g, ' ')                       // phone/ref digit runs
    .replace(/\b[a-z]\b/g, ' ')                        // d.o.o. → d o o → gone
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stable idempotency key. Same charge from Gmail and CSV collapses to one row. */
export async function dedupeHash({ userId, postedDate, amountMinor, descriptor }) {
  const key = [userId, postedDate, amountMinor, normalizeDescriptor(descriptor)].join('|');
  const bytes = new TextEncoder().encode(key);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Convert to the user's reporting currency. Only the EUR/BAM leg is exact. */
export function toReporting(amountMinor, from, to, rates = {}) {
  if (from === to) return amountMinor;
  if (from === 'EUR' && to === 'BAM') return Math.round(amountMinor * BAM_PER_EUR);
  if (from === 'BAM' && to === 'EUR') return Math.round(amountMinor / BAM_PER_EUR);
  const rate = rates[`${from}_${to}`];
  if (!rate) throw new Error(`No FX rate for ${from}→${to}`);
  return Math.round(amountMinor * rate);
}
