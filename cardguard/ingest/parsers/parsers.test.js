/**
 * node --test cardguard/ingest/parsers/parsers.test.js
 *
 * Fixtures below are shaped like real exports: semicolon-delimited, a preamble
 * of account-holder junk above the header, DD.MM.YYYY dates, 1.234,56 amounts,
 * and split Duguje/Potražuje columns.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAmount, parseDate, normalizeDescriptor } from './normalize.js';
import { parseCsv, findHeader, mapColumns, parseStatementCsv } from './statement-parser.js';
import { parseReceipt } from './receipt-parser.js';
import { detectRecurring } from './recurrence.js';

// ---------------------------------------------------------------------------
// normalize
// ---------------------------------------------------------------------------

test('parseAmount: EU format with thousands separator', () => {
  assert.deepEqual(parseAmount('1.234,56 KM'), { amountMinor: 123456, currency: 'BAM', isCredit: true });
});

test('parseAmount: US format with thousands separator', () => {
  assert.equal(parseAmount('$1,234.56').amountMinor, 123456);
  assert.equal(parseAmount('$1,234.56').currency, 'USD');
});

test('parseAmount: the ambiguous case resolves by last separator', () => {
  assert.equal(parseAmount('1.234').amountMinor, 123400);   // 3 trailing digits → thousands
  assert.equal(parseAmount('12,99').amountMinor, 1299);     // 2 trailing digits → decimals
});

test('parseAmount: negatives and accounting parens', () => {
  assert.equal(parseAmount('-12,99 EUR').amountMinor, -1299);
  assert.equal(parseAmount('(4.50)').amountMinor, -450);
});

test('parseDate: BiH dotted format', () => {
  assert.equal(parseDate('12.09.2026.'), '2026-09-12');
  assert.equal(parseDate('5.3.2026'), '2026-03-05');
});

test('parseDate: ISO wins and is unambiguous', () => {
  assert.equal(parseDate('2026-01-31'), '2026-01-31');
});

test('normalizeDescriptor strips reference blobs but keeps real words', () => {
  const out = normalizeDescriptor('SPOTIFY P0A1B2C3D4 STOCKHOLM SE 12.09.');
  assert.equal(out, 'spotify stockholm se');
});

test('normalizeDescriptor folds diacritics and drops payment boilerplate', () => {
  // "card payment" in Bosnian is pure boilerplate — nothing identifying survives.
  assert.equal(normalizeDescriptor('PLAĆANJE KARTICOM'), '');
  // …but a real merchant name inside the same noise does survive, folded.
  assert.equal(normalizeDescriptor('BINGO d.o.o. SARAJEVO - PLAĆANJE KARTICOM'), 'bingo sarajevo');
});

test('normalizeDescriptor is stable across a merchants reference drift', () => {
  const a = normalizeDescriptor('SPOTIFY P0A1B2C3D4 STOCKHOLM SE');
  const b = normalizeDescriptor('SPOTIFY X9Z8Y7W6V5 STOCKHOLM SE');
  assert.equal(a, b, 'same merchant must group despite a different reference code');
});

// ---------------------------------------------------------------------------
// statement parser
// ---------------------------------------------------------------------------

const RAIFFEISEN_CSV = `Izvod po transakcijskom računu
Vlasnik računa:;COYLE STEVEN
IBAN:;BA39 1610 0000 0123 4567
Period:;01.08.2026 - 31.08.2026

Datum knjiženja;Opis transakcije;Duguje;Potražuje;Valuta;Stanje
03.08.2026;SPOTIFY P0A1B2C3D4 STOCKHOLM SE;19,56;;BAM;1.480,44
05.08.2026;NETFLIX.COM 866-579-7172 NL;25,43;;BAM;1.455,01
07.08.2026;PLATA - AUGUST;;2.400,00;BAM;3.855,01
12.08.2026;OPENAI *CHATGPT SUBSCR SAN FRANCISCO;39,12;;BAM;3.815,89
15.08.2026;BINGO DOO SARAJEVO;87,20;;BAM;3.728,69
`;

test('parseCsv auto-detects the semicolon delimiter', () => {
  const rows = parseCsv(RAIFFEISEN_CSV);
  assert.ok(rows.length > 5);
  assert.equal(rows[0][0], 'Izvod po transakcijskom računu');
});

test('findHeader skips the preamble and locates the real header row', () => {
  const rows = parseCsv(RAIFFEISEN_CSV);
  const idx = findHeader(rows);
  assert.equal(rows[idx][0], 'Datum knjiženja');
});

test('mapColumns resolves Bosnian headers, preferring the first date column', () => {
  const rows = parseCsv(RAIFFEISEN_CSV);
  const cols = mapColumns(rows[findHeader(rows)]);
  assert.equal(cols.date, 0);
  assert.equal(cols.description, 1);
  assert.equal(cols.debit, 2);
  assert.equal(cols.credit, 3);
  assert.equal(cols.currency, 4);
});

test('parseStatementCsv keeps charges, drops the incoming salary credit', async () => {
  const { transactions, skipped } = await parseStatementCsv(RAIFFEISEN_CSV, { userId: 'u1' });

  assert.equal(transactions.length, 4, 'four debits');
  assert.ok(skipped.some((s) => s.reason === 'credit, not a charge'), 'salary skipped');

  const spotify = transactions[0];
  assert.equal(spotify.postedDate, '2026-08-03');
  assert.equal(spotify.amountMinor, -1956);       // 19,56 KM out
  assert.equal(spotify.currency, 'BAM');
  assert.equal(spotify.dedupeHash.length, 64);
});

test('dedupe hash is stable across re-import of the same file', async () => {
  const a = await parseStatementCsv(RAIFFEISEN_CSV, { userId: 'u1' });
  const b = await parseStatementCsv(RAIFFEISEN_CSV, { userId: 'u1' });
  assert.deepEqual(a.transactions.map((t) => t.dedupeHash), b.transactions.map((t) => t.dedupeHash));
});

test('a Wise-style English export parses through the same code path', async () => {
  const wise = [
    'Date,Description,Amount,Currency',
    '2026-08-04,"Spotify AB",-10.99,EUR',
    '2026-08-09,"GitHub Inc",-4.00,EUR',
  ].join('\n');
  const { transactions } = await parseStatementCsv(wise, { userId: 'u1', defaultCurrency: 'EUR' });
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0].amountMinor, -1099);
  assert.equal(transactions[0].currency, 'EUR');
});

// ---------------------------------------------------------------------------
// receipt parser
// ---------------------------------------------------------------------------

test('parseReceipt extracts merchant, amount, interval and next renewal', () => {
  const r = parseReceipt({
    id: 'msg-1',
    from: 'Spotify <no-reply@spotify.com>',
    subject: 'Your Spotify receipt',
    date: 'Mon, 03 Aug 2026 09:14:00 +0200',
    body: `
      <p>Thanks for your payment.</p>
      <table><tr><td>Premium Duo</td><td>€10.99 / month</td></tr>
      <tr><td><b>Total</b></td><td>€10.99</td></tr></table>
      <p>Next billing date: 03.09.2026.</p>`,
  });

  assert.equal(r.merchantKey, 'spotify');
  assert.equal(r.amountMinor, 1099);
  assert.equal(r.currency, 'EUR');
  assert.equal(r.interval, 'month');
  assert.equal(r.chargedOn, '2026-08-03');
  assert.equal(r.nextRenewalDate, '2026-09-03');
  assert.ok(r.confidence >= 0.7, `confidence was ${r.confidence}`);
});

test('parseReceipt handles a Bosnian-language receipt', () => {
  const r = parseReceipt({
    from: 'Racuni <info@telemach.ba>',
    subject: 'Vaš račun za august',
    date: 'Tue, 04 Aug 2026 10:00:00 +0200',
    body: 'Ukupno za plaćanje: 45,90 KM\nPretplata se obnavlja mjesečno.',
  });

  assert.equal(r.amountMinor, 4590);
  assert.equal(r.currency, 'BAM');
  assert.equal(r.interval, 'month');
});

test('parseReceipt flags a cancellation confirmation', () => {
  const r = parseReceipt({
    from: 'Adobe <mail@adobe.com>',
    subject: 'Your subscription has been cancelled',
    date: 'Wed, 05 Aug 2026 12:00:00 +0200',
    body: 'Your Creative Cloud subscription has been cancelled.',
  });
  assert.equal(r.isCancellation, true);
});

test('parseReceipt degrades gracefully on an unknown sender', () => {
  const r = parseReceipt({
    from: 'billing@some-tiny-saas.io',
    subject: 'Invoice',
    date: 'Wed, 05 Aug 2026 12:00:00 +0200',
    body: 'Total $7.00',
  });
  assert.equal(r.merchantKey, 'some-tiny-saas');
  assert.equal(r.amountMinor, 700);
  assert.ok(r.confidence < 0.7, 'low confidence on an unknown sender');
});

// ---------------------------------------------------------------------------
// recurrence
// ---------------------------------------------------------------------------

const monthly = (day, amountMinor) => ({
  postedDate: day,
  amountMinor: -amountMinor,
  currency: 'BAM',
  descriptorKey: 'spotify stockholm se',
  descriptionRaw: 'SPOTIFY STOCKHOLM SE',
});

test('detectRecurring finds a monthly charge despite date drift', () => {
  const [sub] = detectRecurring([
    monthly('2026-05-03', 1956),
    monthly('2026-06-02', 1956),
    monthly('2026-07-04', 1958),   // FX wobble
    monthly('2026-08-03', 1956),
  ]);

  assert.equal(sub.interval, 'month');
  assert.equal(sub.intervalCount, 1);
  assert.equal(sub.occurrences, 4);
  assert.ok(sub.confidence > 0.8, `confidence ${sub.confidence}`);
  assert.equal(sub.nextRenewalDate, '2026-09-02');
});

test('detectRecurring flags a price hike against the baseline', () => {
  const [sub] = detectRecurring([
    monthly('2026-05-03', 1956),
    monthly('2026-06-02', 1956),
    monthly('2026-07-04', 1956),
    monthly('2026-08-03', 2400),   // +22%
  ]);
  assert.equal(sub.status, 'price_hike');
  assert.ok(sub.priceDeltaPct > 20, `delta ${sub.priceDeltaPct}`);
  assert.equal(sub.baselineAmountMinor, 1956);
});

test('detectRecurring ignores irregular one-off shopping', () => {
  const groceries = [
    { postedDate: '2026-05-03', amountMinor: -8720, currency: 'BAM', descriptorKey: 'bingo doo', descriptionRaw: 'BINGO' },
    { postedDate: '2026-05-11', amountMinor: -3410, currency: 'BAM', descriptorKey: 'bingo doo', descriptionRaw: 'BINGO' },
    { postedDate: '2026-06-29', amountMinor: -15200, currency: 'BAM', descriptorKey: 'bingo doo', descriptionRaw: 'BINGO' },
  ];
  assert.equal(detectRecurring(groceries).length, 0);
});

test('detectRecurring detects an annual subscription', () => {
  const [sub] = detectRecurring([
    monthly('2024-08-03', 19500),
    monthly('2025-08-05', 19500),
    monthly('2026-08-04', 19500),
  ]);
  assert.equal(sub.interval, 'year');
});

test('detectRecurring splits the same merchant across two cards', () => {
  const subs = detectRecurring([
    { ...monthly('2026-06-02', 1956), cardId: 'card-a' },
    { ...monthly('2026-07-02', 1956), cardId: 'card-a' },
    { ...monthly('2026-06-15', 4300), cardId: 'card-b' },
    { ...monthly('2026-07-15', 4300), cardId: 'card-b' },
  ]);
  assert.equal(subs.length, 2);
});
