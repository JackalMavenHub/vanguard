/**
 * Bank statement (CSV / XLS) → transaction rows.
 *
 * BiH e-banking exports are not standardised. Across Raiffeisen, UniCredit,
 * NLB, Sparkasse, ASA and Addiko you encounter, in the same country:
 *   - headers in Bosnian, Croatian, Serbian, or English
 *   - Latin and Cyrillic
 *   - a single signed "Iznos" column, OR split "Duguje"/"Potražuje" (debit/credit)
 *   - dates as DD.MM.YYYY.
 *   - amounts as 1.234,56
 *   - a preamble of 3–10 junk rows above the real header (account holder, IBAN,
 *     statement period), which breaks every naive CSV reader
 *
 * So the parser does not take a schema. It *finds* the header row by scoring
 * every row against known column vocabularies, then maps columns by synonym.
 *
 * XLS/XLSX: convert to rows with SheetJS in the caller
 * (`XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false })`) and pass the
 * resulting array-of-arrays to `parseStatementRows`. Everything below is
 * format-agnostic, so CSV and spreadsheet paths share one code path.
 */

import { parseAmount, parseDate, normalizeDescriptor, detectCurrency, dedupeHash } from './normalize.js';

/**
 * Column synonyms. Matching is diacritic-insensitive and case-insensitive, so
 * "Datum knjiženja", "DATUM KNJIZENJA" and "datum knjizenja" all hit.
 */
const COLUMN_SYNONYMS = {
  date: [
    'datum', 'datum knjizenja', 'datum valute', 'datum transakcije',
    'datum izvrsenja', 'date', 'booking date', 'value date', 'transaction date',
  ],
  description: [
    'opis', 'opis transakcije', 'svrha', 'svrha doznake', 'svrha placanja',
    'naziv primaoca', 'primalac', 'partner', 'detalji',
    'description', 'details', 'merchant', 'reference', 'narrative', 'payee',
  ],
  amount: ['iznos', 'iznos transakcije', 'amount', 'value'],
  debit:  ['duguje', 'zaduzenje', 'isplata', 'debit', 'paid out', 'withdrawal'],
  credit: ['potrazuje', 'odobrenje', 'uplata', 'credit', 'paid in', 'deposit'],
  currency: ['valuta', 'vrsta valute', 'currency', 'ccy'],
  balance: ['stanje', 'saldo', 'novo stanje', 'balance', 'running balance'],
};

const fold = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Minimal RFC-4180 CSV reader: handles quoted fields, embedded separators,
 * escaped quotes and CRLF. Auto-detects ';' vs ',' vs tab, because BiH exports
 * overwhelmingly use ';' (the comma is busy being a decimal mark).
 *
 * @returns {string[][]}
 */
export function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');            // strip BOM
  const delimiter = detectDelimiter(src);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === delimiter) { row.push(field); field = ''; continue; }
    if (c === '\r') continue;
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

function detectDelimiter(src) {
  const sample = src.split('\n').slice(0, 20).join('\n');
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let inQuotes = false;
  for (const c of sample) {
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && c in counts) counts[c]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * Score every row on how many cells look like known column names; the best
 * scoring row within the first 25 is the header. This is what makes the parser
 * survive the preamble junk that BiH exports put above the table.
 */
export function findHeader(rows) {
  const allSynonyms = Object.values(COLUMN_SYNONYMS).flat();
  let best = { index: -1, score: 0 };

  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const score = rows[i].reduce((acc, cell) => {
      const f = fold(cell);
      if (!f) return acc;
      return acc + (allSynonyms.some((s) => f === s || f.includes(s)) ? 1 : 0);
    }, 0);
    if (score > best.score) best = { index: i, score };
  }
  // A real header matches at least a date-ish and a description-ish column.
  return best.score >= 2 ? best.index : -1;
}

/** Map header cells onto canonical field names. */
export function mapColumns(headerRow) {
  const map = {};
  headerRow.forEach((cell, idx) => {
    const f = fold(cell);
    if (!f) return;
    for (const [field, synonyms] of Object.entries(COLUMN_SYNONYMS)) {
      if (map[field] !== undefined) continue;
      if (synonyms.some((s) => f === s) || synonyms.some((s) => f.includes(s))) {
        map[field] = idx;
        return;
      }
    }
  });
  return map;
}

/**
 * @typedef {Object} StatementRow
 * @property {string} postedDate       ISO
 * @property {string} descriptionRaw
 * @property {number} amountMinor      negative = money out
 * @property {string} currency
 * @property {string} descriptorKey    normalised, for grouping
 * @property {string} dedupeHash
 */

/**
 * @param {string[][]} rows            array-of-arrays from parseCsv or SheetJS
 * @param {Object}     opts
 * @param {string}     opts.userId
 * @param {string}     [opts.defaultCurrency='BAM']
 * @returns {Promise<{ transactions: StatementRow[], skipped: Array, columns: Object }>}
 */
export async function parseStatementRows(rows, { userId, defaultCurrency = 'BAM' } = {}) {
  const headerIdx = findHeader(rows);
  if (headerIdx === -1) {
    throw new Error(
      'Could not locate a header row. Export the statement as CSV with column ' +
      'titles included, or map the columns manually.'
    );
  }

  const columns = mapColumns(rows[headerIdx]);
  if (columns.date === undefined) throw new Error('No date column found.');
  if (columns.amount === undefined && columns.debit === undefined) {
    throw new Error('No amount column found (looked for Iznos / Duguje / Amount).');
  }

  const transactions = [];
  const skipped = [];

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const cell = (key) => (columns[key] === undefined ? '' : (r[columns[key]] ?? ''));

    const postedDate = parseDate(cell('date'));
    if (!postedDate) { skipped.push({ row: i, reason: 'unparseable date', raw: r }); continue; }

    const currency = detectCurrency(cell('currency')) ?? defaultCurrency;

    // Signed single column, or split debit/credit columns.
    let amountMinor = null;
    if (columns.amount !== undefined && String(cell('amount')).trim()) {
      const parsed = parseAmount(cell('amount'), currency);
      if (parsed) amountMinor = parsed.amountMinor;
    }
    if (amountMinor === null) {
      const debit = parseAmount(cell('debit'), currency);
      const credit = parseAmount(cell('credit'), currency);
      if (debit && Math.abs(debit.amountMinor) > 0) amountMinor = -Math.abs(debit.amountMinor);
      else if (credit && Math.abs(credit.amountMinor) > 0) amountMinor = Math.abs(credit.amountMinor);
    }
    if (amountMinor === null || amountMinor === 0) {
      skipped.push({ row: i, reason: 'no amount', raw: r });
      continue;
    }

    // Subscriptions are money OUT. Incoming credits are noise for our purpose.
    if (amountMinor > 0) { skipped.push({ row: i, reason: 'credit, not a charge', raw: r }); continue; }

    const descriptionRaw = String(cell('description') || '').trim() || '(no description)';

    transactions.push({
      postedDate,
      descriptionRaw,
      amountMinor,
      currency,
      descriptorKey: normalizeDescriptor(descriptionRaw),
      dedupeHash: await dedupeHash({ userId, postedDate, amountMinor, descriptor: descriptionRaw }),
      source: 'statement',
      sourceRef: `row:${i + 1}`,
    });
  }

  return { transactions, skipped, columns, headerIndex: headerIdx };
}

/** Convenience: raw CSV text straight to transactions. */
export async function parseStatementCsv(text, opts) {
  return parseStatementRows(parseCsv(text), opts);
}
