/**
 * Recurrence detection — the part that turns a pile of transactions into
 * "this is a subscription".
 *
 * A charge is recurring when the SAME merchant bills a STABLE amount at a
 * REGULAR cadence. Each of those three words is a tolerance, not an equality:
 *
 *   merchant  — descriptors drift ("SPOTIFY AB" vs "SPOTIFY P0A1B2"), so we
 *               group on the normalised descriptor, not the raw string.
 *   amount    — FX on a foreign card makes the settled BAM figure wobble by a
 *               percent or two every month even when the EUR price is fixed.
 *               So: relative tolerance, not exact match.
 *   cadence   — billing dates slide across weekends and month lengths. A
 *               "monthly" charge lands 28–34 days apart. So: bucket the median
 *               gap, and measure dispersion to score confidence.
 *
 * This is deliberately conservative. A false positive nags the user about a
 * subscription that does not exist, which erodes trust in the whole app faster
 * than a missed one.
 */

const DAY = 86_400_000;

/** Median gap in days → interval bucket. Ranges absorb weekend/month drift. */
const INTERVAL_BUCKETS = [
  { interval: 'week',    count: 1, min: 5,   max: 9   },
  { interval: 'month',   count: 1, min: 26,  max: 35  },
  { interval: 'quarter', count: 1, min: 85,  max: 96  },
  { interval: 'year',    count: 1, min: 350, max: 380 },
  // Two-monthly and six-monthly are rare but real (some hosting, some insurance)
  { interval: 'month',   count: 2, min: 56,  max: 66  },
  { interval: 'month',   count: 6, min: 175, max: 190 },
];

/**
 * @param {Array<{postedDate:string, amountMinor:number, currency:string,
 *                descriptorKey:string, descriptionRaw:string, cardId?:string}>} transactions
 * @param {Object} [opts]
 * @param {number} [opts.amountTolerance=0.06]  ±6% absorbs FX markup drift
 * @param {number} [opts.minOccurrences=2]      2 charges = candidate, 3 = confident
 * @returns {Array<SubscriptionCandidate>}
 */
export function detectRecurring(transactions, opts = {}) {
  const { amountTolerance = 0.06, minOccurrences = 2 } = opts;

  // ---- group by merchant descriptor (+ card, so one service on two cards
  //      is two subscriptions, which is what the user actually wants to see)
  const groups = new Map();
  for (const tx of transactions) {
    const key = `${tx.descriptorKey}|${tx.currency}|${tx.cardId ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tx);
  }

  const candidates = [];

  for (const [, txs] of groups) {
    if (txs.length < minOccurrences) continue;

    const sorted = [...txs].sort((a, b) => a.postedDate.localeCompare(b.postedDate));

    // ---- amount stability, measured against the median (robust to one outlier)
    const amounts = sorted.map((t) => Math.abs(t.amountMinor));
    const medianAmount = median(amounts);
    if (medianAmount === 0) continue;

    const withinTolerance = amounts.filter(
      (a) => Math.abs(a - medianAmount) / medianAmount <= amountTolerance
    ).length;
    const amountStability = withinTolerance / amounts.length;
    if (amountStability < 0.6) continue;    // prices all over the place → not a sub

    // ---- cadence
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) {
      gaps.push(
        (Date.parse(`${sorted[i].postedDate}T00:00:00Z`) -
         Date.parse(`${sorted[i - 1].postedDate}T00:00:00Z`)) / DAY
      );
    }
    if (!gaps.length) continue;

    const medianGap = median(gaps);
    const bucket = INTERVAL_BUCKETS.find((b) => medianGap >= b.min && medianGap <= b.max);
    if (!bucket) continue;                  // irregular → not a subscription

    // Dispersion: how tightly do the gaps cluster around the median?
    const spread = gaps.length > 1
      ? gaps.reduce((acc, g) => acc + Math.abs(g - medianGap), 0) / gaps.length / medianGap
      : 0.15;                               // single gap → assume moderate uncertainty
    const cadenceStability = clamp(1 - spread * 2, 0, 1);

    // ---- price-hike detection: compare the most recent charge to the baseline
    //      of everything before it, not to the immediately previous charge
    //      (which would miss a slow two-step increase).
    const latest = sorted[sorted.length - 1];
    const latestAmount = Math.abs(latest.amountMinor);
    const priorAmounts = amounts.slice(0, -1);
    const baseline = priorAmounts.length ? median(priorAmounts) : latestAmount;
    const priceDelta = baseline ? (latestAmount - baseline) / baseline : 0;
    const priceHike = priceDelta > amountTolerance;

    // ---- dormancy: nothing charged for more than two intervals
    const expectedGapDays = medianGap;
    const daysSinceLast = (Date.now() - Date.parse(`${latest.postedDate}T00:00:00Z`)) / DAY;
    const dormant = daysSinceLast > expectedGapDays * 2.2;

    const occurrenceWeight = clamp((sorted.length - 1) / 3, 0, 1);
    const confidence = Number(
      (0.45 * cadenceStability + 0.35 * amountStability + 0.20 * occurrenceWeight).toFixed(2)
    );

    candidates.push({
      descriptorKey: sorted[0].descriptorKey,
      merchantName: cleanestDescription(sorted),
      cardId: sorted[0].cardId ?? null,
      currency: sorted[0].currency,

      amountMinor: latestAmount,
      baselineAmountMinor: Math.round(baseline),
      previousAmountMinor: priorAmounts.length ? Math.abs(sorted[sorted.length - 2].amountMinor) : null,

      interval: bucket.interval,
      intervalCount: bucket.count,
      medianGapDays: Math.round(medianGap),

      firstChargedAt: sorted[0].postedDate,
      lastChargedAt: latest.postedDate,
      nextRenewalDate: projectNext(latest.postedDate, medianGap),

      occurrences: sorted.length,
      status: dormant ? 'dormant' : priceHike ? 'price_hike' : 'active',
      priceDeltaPct: Number((priceDelta * 100).toFixed(1)),

      confidence,
      transactionIds: sorted.map((t) => t.id).filter(Boolean),
    });
  }

  return candidates.sort((a, b) => b.confidence - a.confidence);
}

/**
 * Pick the most human-readable descriptor in the group. Bank descriptors carry
 * a per-charge reference blob; the shortest one usually has the least noise.
 */
function cleanestDescription(txs) {
  return [...txs]
    .map((t) => t.descriptionRaw ?? '')
    .filter(Boolean)
    .sort((a, b) => a.length - b.length)[0] ?? txs[0].descriptorKey;
}

function projectNext(lastIso, gapDays) {
  const d = new Date(`${lastIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.round(gapDays));
  return d.toISOString().slice(0, 10);
}

function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
