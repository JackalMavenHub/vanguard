/**
 * Money and date helpers, shared by the demo data and the UI so a figure can
 * never be computed two different ways in two different places.
 *
 * Amounts are always integer minor units. Conversion to the reporting currency
 * happens at the edge, once, right before formatting.
 */

/** Fixed by the BiH currency board — not a market rate, so no FX feed needed. */
export const BAM_PER_EUR = 1.95583;

export const toBamMinor = (minor, currency) =>
  currency === 'EUR' ? Math.round(minor * BAM_PER_EUR) : minor;

/** Normalise any billing interval to a monthly figure, in BAM minor units. */
export function monthlyEquivalentMinor(sub) {
  const base = toBamMinor(sub.amountMinor, sub.currency);
  const n = sub.intervalCount || 1;
  switch (sub.interval) {
    case 'week': return Math.round((base * 52) / 12 / n);
    case 'quarter': return Math.round(base / (3 * n));
    case 'year': return Math.round(base / (12 * n));
    default: return Math.round(base / n);
  }
}

export function fmtMoney(minor, currency, { decimals = 2 } = {}) {
  const n = (minor / 100).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (currency === 'BAM') return `${n} KM`;
  if (currency === 'EUR') return `€${n}`;
  if (currency === 'USD') return `$${n}`;
  return `${n} ${currency}`;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

export const daysUntil = (iso) =>
  Math.round(
    (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${todayIso()}T00:00:00Z`)) / 86_400_000
  );

export const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', timeZone: 'UTC',
  });
