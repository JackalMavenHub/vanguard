/**
 * Demo state. In the real app these come from Supabase; the shapes match the
 * tables in db/schema.sql exactly so swapping the source is a one-line change.
 *
 * Amounts are integer minor units, never floats — same rule as the backend.
 */

import { monthlyEquivalentMinor } from './money.js';

export const USER = {
  displayName: 'Steven Coyle',
  email: 'coylesteven06@gmail.com',
  homeCurrency: 'BAM',
  city: 'Sarajevo',
};

export const CARDS = [
  { id: 'all',    label: 'All cards',      short: 'All',   issuer: null,                  last4: null,   currency: null,  kind: 'all' },
  { id: 'wise',   label: 'Wise EUR',       short: 'Wise',  issuer: 'Wise',                last4: '4417', currency: 'EUR', kind: 'wise_card' },
  { id: 'raiff',  label: 'Raiffeisen Visa',short: 'Visa',  issuer: 'Raiffeisen Bank BiH', last4: '8102', currency: 'BAM', kind: 'local_debit' },
  { id: 'unicr',  label: 'UniCredit Master',short: 'UniCredit', issuer: 'UniCredit Bank', last4: '3390', currency: 'BAM', kind: 'local_credit' },
];

/**
 * status: active | price_hike | cancel_pending | trialing | dormant
 * Everything the UI needs to render a row and open the cancel drawer.
 */
export const SUBSCRIPTIONS = [
  {
    id: 's1', merchantKey: 'openai', merchantName: 'OpenAI', planName: 'ChatGPT Plus',
    cardId: 'wise', amountMinor: 2000, currency: 'EUR',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(2), lastChargedAt: daysAgo(28),
    status: 'active', category: 'ai', confidence: 0.96, detectedBy: 'gmail',
  },
  {
    id: 's2', merchantKey: 'spotify', merchantName: 'Spotify', planName: 'Premium Duo',
    cardId: 'raiff', amountMinor: 2956, currency: 'BAM',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(4), lastChargedAt: daysAgo(26),
    status: 'price_hike', baselineAmountMinor: 2542, priceDeltaPct: 16.3,
    category: 'music', confidence: 0.94, detectedBy: 'statement',
  },
  {
    id: 's3', merchantKey: 'netflix', merchantName: 'Netflix', planName: 'Standard',
    cardId: 'raiff', amountMinor: 2543, currency: 'BAM',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(9), lastChargedAt: daysAgo(21),
    status: 'cancel_pending', cancelRequestedAt: daysAgo(3),
    category: 'streaming', confidence: 0.99, detectedBy: 'gmail',
  },
  {
    id: 's4', merchantKey: 'adobe', merchantName: 'Adobe', planName: 'Creative Cloud',
    cardId: 'unicr', amountMinor: 11743, currency: 'BAM',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(12), lastChargedAt: daysAgo(18),
    status: 'active', category: 'software', confidence: 0.91, detectedBy: 'statement',
  },
  {
    id: 's5', merchantKey: 'github', merchantName: 'GitHub', planName: 'Copilot Pro',
    cardId: 'wise', amountMinor: 1000, currency: 'EUR',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(15), lastChargedAt: daysAgo(15),
    status: 'active', category: 'dev', confidence: 0.97, detectedBy: 'gmail',
  },
  {
    id: 's6', merchantKey: 'aws', merchantName: 'Amazon Web Services', planName: 'Hosting + NAT GW',
    cardId: 'wise', amountMinor: 4127, currency: 'EUR',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(19), lastChargedAt: daysAgo(11),
    status: 'price_hike', baselineAmountMinor: 1890, priceDeltaPct: 118.4,
    category: 'cloud', confidence: 0.88, detectedBy: 'statement',
  },
  {
    id: 's7', merchantKey: 'anthropic', merchantName: 'Anthropic', planName: 'Claude Pro',
    cardId: 'wise', amountMinor: 1800, currency: 'EUR',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(23), lastChargedAt: daysAgo(7),
    status: 'active', category: 'ai', confidence: 0.95, detectedBy: 'gmail',
  },
  {
    id: 's8', merchantKey: 'telemach_ba', merchantName: 'Telemach BH', planName: 'Internet + TV',
    cardId: 'raiff', amountMinor: 6900, currency: 'BAM',
    interval: 'month', intervalCount: 1,
    nextRenewalDate: daysFromNow(26), lastChargedAt: daysAgo(4),
    status: 'active', category: 'telecom', confidence: 0.99, detectedBy: 'statement',
  },
  {
    id: 's9', merchantKey: 'jetbrains', merchantName: 'JetBrains', planName: 'All Products Pack',
    cardId: 'wise', amountMinor: 28900, currency: 'EUR',
    interval: 'year', intervalCount: 1,
    nextRenewalDate: daysFromNow(58), lastChargedAt: daysAgo(307),
    status: 'active', category: 'dev', confidence: 0.93, detectedBy: 'gmail',
  },
];

/**
 * Six months of realised spend, in BAM minor units, broken down per card so the
 * trend chart answers the same question as the card filter above it.
 *
 * The CURRENT month is not hard-coded — it is summed from SUBSCRIPTIONS through
 * the same monthlyEquivalentMinor() the header uses. That is deliberate: a
 * hard-coded last bar drifts away from the hero figure the moment either
 * changes, and a dashboard that contradicts itself in two places is worse than
 * one that shows nothing.
 */
const currentByCard = () =>
  SUBSCRIPTIONS.reduce((acc, s) => {
    if (s.status === 'dormant') return acc;
    acc[s.cardId] = (acc[s.cardId] ?? 0) + monthlyEquivalentMinor(s);
    return acc;
  }, {});

export const BURN_HISTORY = [
  { month: 'Mar', byCard: { wise: 16400, raiff: 11097, unicr: 11743 } },
  { month: 'Apr', byCard: { wise: 17650, raiff: 11812, unicr: 11743 } },
  { month: 'May', byCard: { wise: 16980, raiff: 11457, unicr: 11743 } },
  { month: 'Jun', byCard: { wise: 19420, raiff: 13157, unicr: 11743 } },
  { month: 'Jul', byCard: { wise: 21300, raiff: 12399, unicr: 11743 } },
  { month: 'Aug', byCard: currentByCard(), isCurrent: true },
];

/** A realistic BiH bank export, for the "try it" path on devices with no
 *  drag-and-drop. Semicolon-delimited, preamble junk, DD.MM.YYYY, 1.234,56. */
export const SAMPLE_CSV = `Izvod po transakcijskom racunu
Vlasnik racuna:;STEVEN COYLE
IBAN:;BA39 1610 0000 0123 4567
Period:;01.06.2026 - 31.08.2026

Datum knjizenja;Opis transakcije;Duguje;Potrazuje;Valuta;Stanje
03.06.2026;SPOTIFY P0A1B2C3D4 STOCKHOLM SE;25,42;;BAM;1.480,44
05.06.2026;NETFLIX.COM AMSTERDAM NL;25,43;;BAM;1.455,01
11.06.2026;TELEMACH BH DOO SARAJEVO;69,00;;BAM;1.386,01
15.06.2026;BINGO DOO SARAJEVO;87,20;;BAM;1.298,81
03.07.2026;SPOTIFY X9Z8Y7W6V5 STOCKHOLM SE;25,42;;BAM;1.273,39
05.07.2026;NETFLIX.COM AMSTERDAM NL;25,43;;BAM;1.247,96
11.07.2026;TELEMACH BH DOO SARAJEVO;69,00;;BAM;1.178,96
19.07.2026;KONZUM SARAJEVO;142,60;;BAM;1.036,36
31.07.2026;PLATA - JULI;;2.400,00;BAM;3.436,36
03.08.2026;SPOTIFY Q4R5S6T7U8 STOCKHOLM SE;29,56;;BAM;3.406,80
05.08.2026;NETFLIX.COM AMSTERDAM NL;25,43;;BAM;3.381,37
11.08.2026;TELEMACH BH DOO SARAJEVO;69,00;;BAM;3.312,37
`;

function daysFromNow(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysAgo(n) {
  return daysFromNow(-n);
}
