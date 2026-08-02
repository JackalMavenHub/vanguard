/**
 * Cancellation Assistant Engine — the knowledge base.
 *
 * Shape of the problem: cancelling is easy for maybe half of these services and
 * deliberately hard for the rest. The data structure therefore encodes not just
 * "where is the button" but *how much friction to expect* and *what to send when
 * there is no button at all*.
 *
 * `difficulty` drives the UI: self_serve gets a single prominent link, the
 * harder tiers surface the template and the gotchas first, because on those the
 * link alone is a trap.
 *
 * ---------------------------------------------------------------------------
 * A note specific to Bosnia & Herzegovina, since it changes what leverage you
 * actually have:
 *
 * BiH is NOT in the EU/EEA. The 14-day distance-selling withdrawal right under
 * EU Directive 2011/83 does not automatically extend to a BiH consumer, and
 * neither does the EU ODR platform. Vendors know this. What DOES apply:
 *
 *   - GDPR Art. 3(1): a controller ESTABLISHED in the EU is bound by GDPR for
 *     all processing, regardless of where the data subject sits. Spotify (SE),
 *     Adobe (IE), Booking (NL) are all EU-established. An Art. 17 erasure
 *     request from Sarajevo is therefore valid and carries a 1-month statutory
 *     deadline. This is the single strongest lever available here, which is why
 *     `eu_leverage` exists as a field.
 *   - Zakon o zaštiti potrošača u BiH (Consumer Protection Act) governs
 *     contracts with vendors doing business in BiH — useful against Telemach,
 *     m:tel, BH Telecom, far less so against a US SaaS.
 *   - Card-level: a Wise/Revolut virtual card can be frozen or deleted, which
 *     is the reliable last resort when a vendor simply will not stop billing.
 *     `card_block_viable` marks where that actually works.
 * ---------------------------------------------------------------------------
 */

/** @typedef {'self_serve'|'friction'|'email_required'|'phone_required'|'impossible'} Difficulty */

export const DIFFICULTY_META = {
  self_serve:     { label: 'Easy',            order: 1, note: 'A few clicks in account settings.' },
  friction:       { label: 'Retention flow',  order: 2, note: 'Expect surveys and discount offers before it lets you go.' },
  email_required: { label: 'Written notice',  order: 3, note: 'No self-serve path — you must put it in writing.' },
  phone_required: { label: 'Phone required',  order: 4, note: 'They will only accept cancellation by phone.' },
  impossible:     { label: 'Block the card',  order: 5, note: 'No workable path — kill the payment instrument.' },
};

/**
 * @typedef {Object} CancellationGuide
 * @property {string}     merchantKey
 * @property {string}     displayName
 * @property {string}     category
 * @property {Difficulty} difficulty
 * @property {string|null} cancelUrl        deep link to the cancel screen itself
 * @property {string|null} manageUrl        billing page, when no deep link exists
 * @property {number}     estMinutes
 * @property {Array<{step:number,text:string,url?:string}>} steps
 * @property {string|null} templateId       key into EMAIL_TEMPLATES
 * @property {string|null} supportEmail
 * @property {string[]}   gotchas          things that cost money if missed
 * @property {number}     noticePeriodDays
 * @property {boolean}    accessUntilPeriodEnd  keep access after cancelling?
 * @property {boolean}    cardBlockViable
 * @property {string|null} euLeverage
 */

/** @type {Record<string, CancellationGuide>} */
export const CANCELLATION_GUIDES = {
  // -------------------------------------------------------------- streaming
  netflix: {
    merchantKey: 'netflix',
    displayName: 'Netflix',
    category: 'streaming',
    difficulty: 'self_serve',
    cancelUrl: 'https://www.netflix.com/cancelplan',
    manageUrl: 'https://www.netflix.com/youraccount',
    estMinutes: 2,
    steps: [
      { step: 1, text: 'Open the cancel page while signed in.', url: 'https://www.netflix.com/cancelplan' },
      { step: 2, text: 'Confirm "Finish Cancellation". There is no retention gauntlet.' },
      { step: 3, text: 'Check for the confirmation email — CardGuard reads it and closes the subscription automatically.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: ['Streaming continues until the end of the paid period — cancel on the last day, not the first.'],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: true,
    euLeverage: null,
  },

  spotify: {
    merchantKey: 'spotify',
    displayName: 'Spotify',
    category: 'music',
    difficulty: 'friction',
    cancelUrl: 'https://www.spotify.com/account/subscription/cancel/',
    manageUrl: 'https://www.spotify.com/account/overview/',
    estMinutes: 4,
    steps: [
      { step: 1, text: 'Go to Account → Manage your plan.', url: 'https://www.spotify.com/account/overview/' },
      { step: 2, text: 'Choose "Cancel Premium".' },
      { step: 3, text: 'Decline the discount offer — it re-enters you into a new billing cycle if accepted.' },
      { step: 4, text: 'Confirm. Your plan shows "Spotify Free" once it has actually worked.' },
    ],
    templateId: 'gdpr_erasure',
    supportEmail: 'privacy@spotify.com',
    gotchas: [
      'Cancelling inside the mobile app when you subscribed via Apple does nothing — see the Apple guide instead.',
      'The 3-months-discounted offer restarts a full commitment period.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: true,
    euLeverage: 'Spotify AB is established in Sweden — GDPR Art. 17 erasure applies to you in BiH.',
  },

  // --------------------------------------------------------------------- AI
  openai: {
    merchantKey: 'openai',
    displayName: 'OpenAI (ChatGPT Plus)',
    category: 'ai',
    difficulty: 'self_serve',
    cancelUrl: 'https://chatgpt.com/#settings/Subscription',
    manageUrl: 'https://platform.openai.com/account/billing/overview',
    estMinutes: 2,
    steps: [
      { step: 1, text: 'In ChatGPT open Settings → Subscription.' },
      { step: 2, text: 'Click "Manage my subscription" — this opens the Stripe billing portal.' },
      { step: 3, text: 'Choose "Cancel plan" and confirm.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'API credits are billed separately from Plus. Cancelling Plus does not stop API usage charges.',
      'Team/Business plans are annual by default and do not refund the remainder.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: true,
    euLeverage: null,
  },

  anthropic: {
    merchantKey: 'anthropic',
    displayName: 'Anthropic (Claude Pro)',
    category: 'ai',
    difficulty: 'self_serve',
    cancelUrl: 'https://claude.ai/settings/billing',
    manageUrl: 'https://claude.ai/settings/billing',
    estMinutes: 2,
    steps: [
      { step: 1, text: 'Open Settings → Billing in Claude.', url: 'https://claude.ai/settings/billing' },
      { step: 2, text: 'Select "Manage subscription" then "Cancel plan".' },
      { step: 3, text: 'Access continues to the end of the paid month.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: ['Console/API billing is a separate account from Claude Pro — check both.'],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: true,
    euLeverage: null,
  },

  // ------------------------------------------------------------------- dev
  github: {
    merchantKey: 'github',
    displayName: 'GitHub',
    category: 'dev',
    difficulty: 'self_serve',
    cancelUrl: 'https://github.com/settings/billing/summary',
    manageUrl: 'https://github.com/settings/billing/summary',
    estMinutes: 3,
    steps: [
      { step: 1, text: 'Settings → Billing and plans → Plans and usage.' },
      { step: 2, text: 'Under your plan choose "Downgrade to Free".' },
      { step: 3, text: 'Separately review Copilot and Actions minutes — they bill independently.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'Copilot is a separate line item and survives a plan downgrade.',
      'Private repos over the free limit become read-only, not deleted.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: false,
    euLeverage: null,
  },

  aws: {
    merchantKey: 'aws',
    displayName: 'Amazon Web Services',
    category: 'cloud',
    difficulty: 'friction',
    cancelUrl: 'https://console.aws.amazon.com/billing/home#/account',
    manageUrl: 'https://console.aws.amazon.com/billing/home',
    estMinutes: 25,
    steps: [
      { step: 1, text: 'Billing → Bills. Identify every service still accruing cost.' },
      { step: 2, text: 'Terminate resources per region — EC2, RDS, NAT Gateways and Elastic IPs are the usual silent bleeders.' },
      { step: 3, text: 'Check EVERY region, not just your default. Cost Explorer → group by region.' },
      { step: 4, text: 'Only then: Account → Close Account.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'An idle NAT Gateway costs ~$32/month on its own and is the single most common surprise line.',
      'Closing the account still bills the current partial month.',
      'S3 buckets with versioning keep charging for non-current versions after you "empty" them.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: false,
    cardBlockViable: false,
    euLeverage: null,
  },

  // ---------------------------------------------------------- the hard ones
  adobe: {
    merchantKey: 'adobe',
    displayName: 'Adobe Creative Cloud',
    category: 'software',
    difficulty: 'friction',
    cancelUrl: 'https://account.adobe.com/plans',
    manageUrl: 'https://account.adobe.com/plans',
    estMinutes: 15,
    steps: [
      { step: 1, text: 'Account → Plans → Manage plan → Cancel your plan.' },
      { step: 2, text: 'Refuse the retention offers (there are typically three screens).' },
      { step: 3, text: 'If the flow dead-ends, switch to live chat — chat agents can cancel when the web flow refuses.' },
      { step: 4, text: 'Demand a cancellation reference number in writing before closing the chat.' },
    ],
    templateId: 'early_termination_dispute',
    supportEmail: null,
    gotchas: [
      'Annual-paid-monthly plans charge a ~50% early termination fee for the remaining term. This is the big one.',
      'Cancelling within 14 days of purchase is a full refund — outside that window the fee applies.',
      'The fee is waived if you switch to a different Adobe plan rather than leaving.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: false,
    euLeverage: 'Adobe Systems Software Ireland Ltd is the EU contracting entity — GDPR Art. 17 applies.',
  },

  amazon_prime: {
    merchantKey: 'amazon_prime',
    displayName: 'Amazon Prime',
    category: 'retail',
    difficulty: 'friction',
    cancelUrl: 'https://www.amazon.com/gp/primecentral',
    manageUrl: 'https://www.amazon.com/gp/primecentral',
    estMinutes: 6,
    steps: [
      { step: 1, text: 'Prime Central → "Manage membership" → "End membership".' },
      { step: 2, text: 'Click through the three "are you sure" screens — the button moves position on each.' },
      { step: 3, text: 'Verify the status reads "Your membership will end on …" and not "paused".' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'The flow offers "Remind me later" and "Pause" in the primary button position — neither cancels anything.',
      'If you have used Prime shipping benefits in the current period, the refund is prorated or void.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: true,
    euLeverage: null,
  },

  apple: {
    merchantKey: 'apple',
    displayName: 'Apple (App Store subscriptions)',
    category: 'platform',
    difficulty: 'self_serve',
    cancelUrl: 'https://apps.apple.com/account/subscriptions',
    manageUrl: 'https://apps.apple.com/account/subscriptions',
    estMinutes: 3,
    steps: [
      { step: 1, text: 'Open the subscriptions page (or Settings → your name → Subscriptions on iOS).' },
      { step: 2, text: 'Pick the subscription, then "Cancel Subscription".' },
      { step: 3, text: 'This is the ONLY place it can be cancelled — the vendor cannot do it for you.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'A subscription bought through Apple cannot be cancelled in the vendor app. Users routinely cancel "in Spotify" and keep getting charged by Apple.',
      'Deleting the app does not cancel anything.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: false,
    euLeverage: null,
  },

  google: {
    merchantKey: 'google',
    displayName: 'Google (One / YouTube Premium)',
    category: 'platform',
    difficulty: 'self_serve',
    cancelUrl: 'https://play.google.com/store/account/subscriptions',
    manageUrl: 'https://payments.google.com/gp/w/u/0/home/subscriptions',
    estMinutes: 3,
    steps: [
      { step: 1, text: 'Open Play → Payments & subscriptions → Subscriptions.' },
      { step: 2, text: 'Select the subscription → Cancel subscription.' },
      { step: 3, text: 'Google One storage is separate from YouTube Premium — cancel each individually.' },
    ],
    templateId: null,
    supportEmail: null,
    gotchas: [
      'Going over the free storage tier after cancelling Google One puts Drive/Photos into read-only after 60 days.',
    ],
    noticePeriodDays: 0,
    accessUntilPeriodEnd: true,
    cardBlockViable: false,
    euLeverage: null,
  },

  // ------------------------------------------------ local BiH telco example
  telemach_ba: {
    merchantKey: 'telemach_ba',
    displayName: 'Telemach BH',
    category: 'telecom',
    difficulty: 'email_required',
    cancelUrl: null,
    manageUrl: 'https://telemach.ba/',
    estMinutes: 20,
    steps: [
      { step: 1, text: 'Written notice is required — a phone call alone is not binding.' },
      { step: 2, text: 'Send the termination notice by email AND keep the delivery confirmation.' },
      { step: 3, text: 'Check the minimum contract term (usually 12 or 24 months) before sending.' },
      { step: 4, text: 'Arrange equipment return — unreturned equipment is invoiced at full price.' },
    ],
    templateId: 'formal_termination_bs',
    supportEmail: 'info@telemach.ba',
    gotchas: [
      'A 30-day notice period is standard — you pay one more month after sending notice.',
      'Terminating inside the minimum term triggers the remaining-months penalty.',
      'Unreturned modem/decoder is charged at replacement cost.',
    ],
    noticePeriodDays: 30,
    accessUntilPeriodEnd: true,
    cardBlockViable: false,
    euLeverage: 'BiH Zakon o zaštiti potrošača applies — a local vendor must accept written termination.',
  },
};

// ---------------------------------------------------------------------------
// Email templates
// ---------------------------------------------------------------------------
// Rendered with {{placeholders}}. Deliberately plain and factual: a template
// that argues gets replied to, a template that states a legal basis and a
// deadline gets actioned.
// ---------------------------------------------------------------------------

export const EMAIL_TEMPLATES = {
  gdpr_erasure: {
    id: 'gdpr_erasure',
    label: 'GDPR erasure request',
    whenToUse: 'The vendor is EU-established and has stalled a normal cancellation.',
    subject: 'Subscription termination and Article 17 erasure request — {{accountEmail}}',
    body: `Dear {{merchantName}},

I am writing to terminate my subscription associated with the account {{accountEmail}}, effective immediately, and to request erasure of my personal data.

Subscription reference: {{subscriptionRef}}
Last charge: {{lastChargeAmount}} on {{lastChargeDate}}

1. Please confirm in writing that the subscription is cancelled and that no further charges will be made to the payment instrument ending {{cardLast4}}.

2. Under Article 17 of Regulation (EU) 2016/679 I request erasure of the personal data you hold about me. As your organisation is established in the EU, the Regulation applies to this processing regardless of my residence in Bosnia and Herzegovina (Article 3(1)).

3. Under Article 12(3) you are required to respond within one month of receipt.

Please treat any further charge after the date of this email as unauthorised.

Regards,
{{userName}}
{{userEmail}}`,
  },

  early_termination_dispute: {
    id: 'early_termination_dispute',
    label: 'Dispute an early termination fee',
    whenToUse: 'You were charged a cancellation penalty you were not clearly told about.',
    subject: 'Dispute of early termination fee — account {{accountEmail}}',
    body: `Dear {{merchantName}},

I cancelled my subscription ({{subscriptionRef}}) on {{cancelDate}} and have been charged an early termination fee of {{feeAmount}}.

I am disputing this charge on the following basis:

1. The fee was not disclosed with due prominence at the point of purchase. Please provide the exact screen and contract text I accepted, including the date and version.

2. Please provide the full calculation of the fee, including the remaining contract term used.

3. If the disclosure cannot be evidenced, I request that the fee be reversed to the payment instrument ending {{cardLast4}}.

Please respond within 14 days. If unresolved, I will raise a chargeback with my card issuer citing non-disclosure, and file a complaint with your supervisory authority.

Regards,
{{userName}}
{{userEmail}}`,
  },

  formal_termination_bs: {
    id: 'formal_termination_bs',
    label: 'Formal termination notice (Bosnian)',
    whenToUse: 'A local BiH vendor that requires written notice.',
    subject: 'Zahtjev za raskid ugovora — {{accountEmail}}',
    body: `Poštovani,

Ovim putem podnosim zahtjev za raskid ugovora o pružanju usluge, zaključenog na ime {{userName}}.

Broj ugovora / korisnički broj: {{subscriptionRef}}
Adresa korisnika: {{userAddress}}
Datum podnošenja zahtjeva: {{today}}

Molim vas da:

1. Potvrdite prijem ovog zahtjeva u pisanoj formi i navedete tačan datum prestanka pružanja usluge.

2. Dostavite konačni obračun, uključujući sve eventualne obaveze do datuma raskida.

3. Obustavite svako dalje zaduživanje platne kartice sa završnim brojevima {{cardLast4}} nakon datuma raskida.

4. Navedete tačan postupak i rok za povrat opreme, ukoliko je primjenjivo.

U skladu sa Zakonom o zaštiti potrošača u Bosni i Hercegovini, očekujem odgovor u zakonskom roku.

S poštovanjem,
{{userName}}
{{userEmail}}
{{userPhone}}`,
  },

  final_warning: {
    id: 'final_warning',
    label: 'Charges continued after cancellation',
    whenToUse: 'You cancelled, they billed you anyway.',
    subject: 'Unauthorised charge after cancellation — {{accountEmail}}',
    body: `Dear {{merchantName}},

I cancelled this subscription on {{cancelDate}}. Despite that, a charge of {{lastChargeAmount}} was taken on {{lastChargeDate}} from the card ending {{cardLast4}}.

This charge was not authorised.

1. Refund {{lastChargeAmount}} to the original payment instrument within 14 days.
2. Confirm in writing that the subscription is terminated and the payment instrument has been removed from your records.

If I do not receive confirmation within 14 days I will instruct my card issuer to raise a chargeback for an unauthorised recurring transaction, and I will submit an erasure request that removes the stored payment credential entirely.

Regards,
{{userName}}
{{userEmail}}`,
  },
};

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

/** Look up a guide, tolerating unknown merchants. */
export function getGuide(merchantKey) {
  return CANCELLATION_GUIDES[merchantKey] ?? null;
}

/**
 * Fill a template. Unresolved placeholders are left visibly bracketed rather
 * than blanked, so the user notices what they still need to supply instead of
 * emailing a sentence with a hole in it.
 */
export function renderTemplate(templateId, context = {}) {
  const tpl = EMAIL_TEMPLATES[templateId];
  if (!tpl) return null;

  const fill = (s) =>
    s.replace(/\{\{(\w+)\}\}/g, (_, key) =>
      context[key] != null && context[key] !== '' ? String(context[key]) : `[${key}]`
    );

  return { id: tpl.id, label: tpl.label, subject: fill(tpl.subject), body: fill(tpl.body) };
}

/** Everything the drawer needs for one subscription, in one call. */
export function buildCancellationPlan(subscription, user = {}) {
  const guide = getGuide(subscription.merchantKey);

  if (!guide) {
    return {
      known: false,
      displayName: subscription.merchantName,
      difficulty: 'friction',
      searchUrl: `https://www.google.com/search?q=${encodeURIComponent(`${subscription.merchantName} cancel subscription`)}`,
      steps: [
        { step: 1, text: 'No stored guide for this merchant yet — search for the vendor cancellation page.' },
        { step: 2, text: 'If nothing self-serve exists, send the written-notice template.' },
      ],
      template: renderTemplate('gdpr_erasure', templateContext(subscription, user)),
    };
  }

  return {
    known: true,
    ...guide,
    meta: DIFFICULTY_META[guide.difficulty],
    template: guide.templateId ? renderTemplate(guide.templateId, templateContext(subscription, user)) : null,
    escalation: renderTemplate('final_warning', templateContext(subscription, user)),
  };
}

function templateContext(sub, user) {
  const fmt = (minor, ccy) =>
    minor == null ? null : `${(minor / 100).toFixed(2)} ${ccy ?? ''}`.trim();

  return {
    merchantName: sub.merchantName,
    accountEmail: user.email,
    userName: user.displayName,
    userEmail: user.email,
    userPhone: user.phone,
    userAddress: user.address,
    subscriptionRef: sub.externalRef ?? sub.id,
    lastChargeAmount: fmt(sub.amountMinor, sub.currency),
    lastChargeDate: sub.lastChargedAt,
    cancelDate: sub.cancelRequestedAt ?? new Date().toISOString().slice(0, 10),
    feeAmount: fmt(sub.feeMinor, sub.currency),
    cardLast4: sub.cardLast4,
    today: new Date().toISOString().slice(0, 10),
  };
}
