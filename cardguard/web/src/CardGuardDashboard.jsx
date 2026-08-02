/**
 * CardGuard — mobile-first subscription dashboard.
 *
 * This is not a mock. The CSV dropzone runs the SAME parser modules the Node
 * ingest pipeline uses (../../ingest/parsers), and the cancel drawer reads the
 * SAME knowledge base the backend seeds from (../../data). Drop a real BiH bank
 * export on it and it will genuinely find your recurring charges in the browser.
 *
 * Layout decisions worth knowing:
 *  - Ruled rows, not floating cards, for the subscription list. The subject is a
 *    ledger; ruled rows let the eye run down the amount column, which is the
 *    whole job of this screen.
 *  - Money is right-aligned and tabular. The hero figure is proportional,
 *    because it stands alone and does not need to align with anything.
 *  - Every status is icon + label + colour, never colour alone — two of the
 *    three status hues sit below 3:1 on the light surface by design.
 *  - The drawer is a bottom sheet: on a phone the thumb lives at the bottom.
 */

import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import {
  Wallet, CreditCard, TrendingUp, TrendingDown, CircleCheck, Clock, Upload, X, ExternalLink,
  Copy, Check, ChevronRight, Sun, Moon, FileText, TriangleAlert, Calendar,
  Mail, LoaderCircle, Inbox, Ban, Info,
} from 'lucide-react';

import { parseStatementCsv } from '../../ingest/parsers/statement-parser.js';
import { detectRecurring } from '../../ingest/parsers/recurrence.js';
import { buildCancellationPlan, DIFFICULTY_META } from '../../data/cancellation-guides.js';
import { USER, CARDS, SUBSCRIPTIONS, BURN_HISTORY, SAMPLE_CSV } from './mockData.js';
import {
  BAM_PER_EUR, toBamMinor, monthlyEquivalentMinor, fmtMoney, daysUntil, shortDate,
} from './money.js';

// ---------------------------------------------------------------------------
// status vocabulary — icon + label + tone, so colour is never load-bearing
// ---------------------------------------------------------------------------

const STATUS = {
  active:         { label: 'Active',              Icon: CircleCheck,   cls: 'text-good bg-good-soft' },
  price_hike:     { label: 'Price hike detected', Icon: TrendingUp,    cls: 'text-warning bg-warning-soft' },
  cancel_pending: { label: 'Cancellation pending',Icon: Clock,         cls: 'text-ink-dim bg-surface-2' },
  trialing:       { label: 'Trial',               Icon: Info,          cls: 'text-accent bg-accent-soft' },
  dormant:        { label: 'Dormant',             Icon: Ban,           cls: 'text-ink-muted bg-surface-2' },
};

function StatusPill({ status }) {
  const s = STATUS[status] ?? STATUS.active;
  const { Icon } = s;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${s.cls}`}>
      <Icon size={12} strokeWidth={2.5} aria-hidden />
      {s.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// theme toggle — stamps data-theme so it beats the OS preference both ways
// ---------------------------------------------------------------------------

function useTheme() {
  const [theme, setTheme] = useState(null); // null = follow OS
  useEffect(() => {
    const root = document.documentElement;
    if (theme) root.setAttribute('data-theme', theme);
    else root.removeAttribute('data-theme');
  }, [theme]);

  const toggle = () => {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = theme ?? (prefersDark ? 'dark' : 'light');
    setTheme(current === 'dark' ? 'light' : 'dark');
  };
  return { theme, toggle };
}

// ---------------------------------------------------------------------------
// Burn trend — single series, so one accent hue and no legend (the title names
// it). Tap-to-select rather than hover-only: a phone has no cursor.
// ---------------------------------------------------------------------------

function BurnTrend({ history, cardId }) {
  // The series follows the card filter, so this chart always answers the same
  // question the rest of the screen is filtered to.
  const data = useMemo(
    () =>
      history.map((h) => ({
        month: h.month,
        minor: cardId === 'all'
          ? Object.values(h.byCard).reduce((a, b) => a + b, 0)
          : (h.byCard[cardId] ?? 0),
      })),
    [history, cardId]
  );

  const [selected, setSelected] = useState(data.length - 1);
  useEffect(() => setSelected(data.length - 1), [cardId, data.length]);

  const max = Math.max(...data.map((d) => d.minor), 1);
  const active = data[selected] ?? data[data.length - 1];

  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Monthly spend, last six months">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold text-ink">Monthly spend</h2>
        <p className="text-[12px] text-ink-dim">
          <span className="tnum font-semibold text-ink">{fmtMoney(active.minor, 'BAM', { decimals: 0 })}</span>
          {' in '}{active.month}
        </p>
      </div>

      <div className="flex h-28 items-end gap-[3px]" role="group">
        {data.map((d, i) => {
          const isActive = i === selected;
          return (
            <button
              key={d.month}
              type="button"
              onClick={() => setSelected(i)}
              aria-label={`${d.month}: ${fmtMoney(d.minor, 'BAM', { decimals: 0 })}`}
              aria-pressed={isActive}
              className="group relative flex h-full flex-1 flex-col justify-end"
            >
              <span
                className="w-full rounded-t transition-opacity"
                style={{
                  height: `${Math.max(6, (d.minor / max) * 100)}%`,
                  background: 'var(--cg-accent)',
                  opacity: isActive ? 1 : 0.32,
                }}
              />
            </button>
          );
        })}
      </div>

      <div className="mt-1.5 flex gap-[3px] border-t border-line pt-1.5">
        {data.map((d, i) => (
          <span
            key={d.month}
            className={`flex-1 text-center text-[10px] ${i === selected ? 'font-semibold text-ink' : 'text-ink-muted'}`}
          >
            {d.month}
          </span>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Renewal timeline — a 30-day rail. Position encodes urgency, which a plain
// list cannot show: "three things land in the same week" is the insight.
// ---------------------------------------------------------------------------

function RenewalTimeline({ subs, onPick }) {
  const window = 30;
  const upcoming = subs
    .map((s) => ({ ...s, d: daysUntil(s.nextRenewalDate) }))
    .filter((s) => s.d >= 0 && s.d <= window)
    .sort((a, b) => a.d - b.d);

  const total = upcoming.reduce((acc, s) => acc + toBamMinor(s.amountMinor, s.currency), 0);

  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Renewals in the next 30 days">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold text-ink">Next 30 days</h2>
        <p className="tnum text-[12px] text-ink-dim">
          {upcoming.length} renewals · <span className="font-semibold text-ink">{fmtMoney(total, 'BAM', { decimals: 0 })}</span>
        </p>
      </div>

      {upcoming.length === 0 ? (
        <p className="py-3 text-[12px] text-ink-muted">Nothing renews in this window.</p>
      ) : (
        <>
          {/*
            Three horizontal bands, so nothing can collide: marks sit ABOVE the
            rail, the rail carries the ticks, and the tick labels sit BELOW it.
            Marks that land on nearby days overlap by design — the 2px surface
            ring is what keeps them legible, rather than a stagger that would
            break the "position = urgency" reading.
          */}
          <div className="relative mt-4 mb-1 h-11">
            <div className="absolute inset-x-0 top-5 h-px bg-line-strong" />

            {[0, 7, 14, 21, 30].map((t) => (
              <div
                key={t}
                className="absolute top-5 flex flex-col items-center"
                style={{ left: `${(t / window) * 100}%`, transform: 'translateX(-50%)' }}
              >
                <span className="block h-1.5 w-px bg-line-strong" />
                <span className="mt-0.5 text-[9px] whitespace-nowrap text-ink-muted">
                  {t === 0 ? 'today' : `+${t}d`}
                </span>
              </div>
            ))}

            {upcoming.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onPick(s)}
                aria-label={`${s.merchantName}, renews in ${s.d} days, ${fmtMoney(s.amountMinor, s.currency)}`}
                // Padded hit area: the visible dot is 10px, the tap target 32px.
                className="absolute top-0 grid size-8 -translate-x-1/2 place-items-center rounded-full"
                style={{ left: `${(s.d / window) * 100}%` }}
              >
                <span
                  className="block size-2.5 rounded-full ring-2"
                  style={{
                    background: s.status === 'price_hike' ? 'var(--cg-warning)'
                      : s.status === 'cancel_pending' ? 'var(--cg-ink-muted)'
                      : 'var(--cg-accent)',
                    '--tw-ring-color': 'var(--cg-surface)',
                  }}
                />
              </button>
            ))}
          </div>

          <ul className="mt-4 divide-y divide-line border-t border-line">
            {upcoming.slice(0, 3).map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onPick(s)}
                  className="flex w-full items-center gap-3 py-2.5 text-left"
                >
                  <span className="w-11 shrink-0 text-[11px] font-semibold text-ink-dim tnum">
                    {s.d === 0 ? 'today' : `${s.d}d`}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{s.merchantName}</span>
                  <span className="tnum text-[13px] font-semibold text-ink">{fmtMoney(s.amountMinor, s.currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// CSV import
//
// Drag-and-drop does not exist on touch, so the dropzone is ALSO a file picker
// and ships a sample statement — otherwise this feature is unreachable on the
// device most people will open this on.
// ---------------------------------------------------------------------------

function StatementImport({ onImported }) {
  const [state, setState] = useState({ status: 'idle' });
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);

  const ingest = useCallback(async (text, name) => {
    setState({ status: 'parsing' });
    try {
      const { transactions, skipped } = await parseStatementCsv(text, { userId: 'demo', defaultCurrency: 'BAM' });
      const found = detectRecurring(transactions, { minOccurrences: 2 });
      setState({ status: 'done', name, count: transactions.length, skipped: skipped.length, found });
      onImported?.(found);
    } catch (err) {
      setState({ status: 'error', message: err.message });
    }
  }, [onImported]);

  const handleFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => ingest(String(reader.result), file.name);
    reader.onerror = () => setState({ status: 'error', message: 'Could not read that file.' });
    reader.readAsText(file);
  };

  return (
    <section className="rounded-xl border border-line bg-surface p-4" aria-label="Import a bank statement">
      <h2 className="mb-1 text-[13px] font-semibold text-ink">Import a statement</h2>
      <p className="mb-3 text-[12px] text-ink-dim">
        CSV export from Raiffeisen, UniCredit, NLB, ASA or Wise. Parsed on this device — nothing is uploaded.
      </p>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files?.[0]); }}
        className={`rounded-lg border-2 border-dashed p-5 text-center transition-colors ${
          dragging ? 'border-accent bg-accent-soft' : 'border-line-strong'
        }`}
      >
        {state.status === 'parsing' ? (
          <p className="flex items-center justify-center gap-2 text-[13px] text-ink-dim">
            <LoaderCircle size={15} className="animate-spin" aria-hidden /> Parsing…
          </p>
        ) : (
          <>
            <Upload size={20} className="mx-auto mb-2 text-ink-muted" aria-hidden />
            <p className="text-[12px] text-ink-dim">
              <span className="hidden sm:inline">Drop a CSV here, or </span>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="font-semibold text-accent underline underline-offset-2"
              >
                choose a file
              </button>
            </p>
            <button
              type="button"
              onClick={() => ingest(SAMPLE_CSV, 'sample-raiffeisen.csv')}
              className="mt-2 text-[11px] text-ink-muted underline underline-offset-2"
            >
              or try the sample export
            </button>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          className="sr-only"
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </div>

      {state.status === 'error' && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-critical-soft p-2.5 text-[12px] text-critical">
          <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden />
          <span>{state.message}</span>
        </p>
      )}

      {state.status === 'done' && (
        <div className="mt-3 rounded-lg bg-surface-2 p-3">
          <p className="flex items-center gap-2 text-[12px] font-semibold text-ink">
            <FileText size={13} aria-hidden />
            {state.name}
          </p>
          <p className="tnum mt-1 text-[12px] text-ink-dim">
            {state.count} charges read · {state.skipped} rows skipped · {state.found.length} recurring found
          </p>

          {state.found.length > 0 && (
            <ul className="mt-2 divide-y divide-line border-t border-line">
              {state.found.map((f) => (
                <li key={f.descriptorKey} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-[12px] text-ink">{f.merchantName}</span>
                  {f.status === 'price_hike' && (
                    <span className="tnum shrink-0 text-[10px] font-semibold text-warning">
                      +{f.priceDeltaPct}%
                    </span>
                  )}
                  <span className="shrink-0 text-[11px] text-ink-muted">{f.interval}ly</span>
                  <span className="tnum shrink-0 text-[12px] font-semibold text-ink">
                    {fmtMoney(f.amountMinor, f.currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Cancel drawer — bottom sheet
// ---------------------------------------------------------------------------

function CancelDrawer({ sub, onClose }) {
  const [copied, setCopied] = useState(null);
  const plan = useMemo(() => (sub ? buildCancellationPlan(sub, USER) : null), [sub]);

  useEffect(() => {
    if (!sub) return;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [sub, onClose]);

  if (!sub || !plan) return null;

  const copy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1800);
    } catch { /* clipboard blocked — the text is on screen and selectable anyway */ }
  };

  const meta = plan.meta ?? DIFFICULTY_META[plan.difficulty] ?? DIFFICULTY_META.friction;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={`Cancel ${sub.merchantName}`}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/45" />

      <div className="relative flex max-h-[88vh] w-full max-w-[480px] flex-col rounded-t-2xl border border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-start gap-3 border-b border-line p-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-ink">Cancel {plan.displayName ?? sub.merchantName}</h2>
            <p className="mt-0.5 text-[12px] text-ink-dim">
              {meta.label} · about {plan.estMinutes ?? 10} min · saves{' '}
              <span className="tnum font-semibold whitespace-nowrap text-ink">
                {fmtMoney(monthlyEquivalentMinor(sub), 'BAM')}/mo
              </span>
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-ink-dim hover:bg-surface-2" aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <p className="mb-4 rounded-lg bg-surface-2 p-2.5 text-[12px] text-ink-dim">{meta.note}</p>

          {plan.cancelUrl && (
            <a
              href={plan.cancelUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mb-4 flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-[14px] font-semibold text-accent-ink"
            >
              Open cancellation page <ExternalLink size={15} aria-hidden />
            </a>
          )}
          {!plan.cancelUrl && plan.searchUrl && (
            <a
              href={plan.searchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mb-4 flex items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-[14px] font-semibold text-accent-ink"
            >
              Find the cancellation page <ExternalLink size={15} aria-hidden />
            </a>
          )}

          <h3 className="mb-2 text-[12px] font-semibold tracking-wide text-ink-dim uppercase">Steps</h3>
          <ol className="mb-5 space-y-2.5">
            {plan.steps.map((s) => (
              <li key={s.step} className="flex gap-3">
                <span className="tnum mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold text-ink-dim">
                  {s.step}
                </span>
                <p className="text-[13px] leading-snug text-ink">{s.text}</p>
              </li>
            ))}
          </ol>

          {plan.gotchas?.length > 0 && (
            <>
              <h3 className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-warning uppercase">
                <TriangleAlert size={13} aria-hidden /> Watch out
              </h3>
              <ul className="mb-5 space-y-2">
                {plan.gotchas.map((g) => (
                  <li key={g} className="rounded-lg bg-warning-soft p-2.5 text-[12px] leading-snug text-ink">{g}</li>
                ))}
              </ul>
            </>
          )}

          {plan.euLeverage && (
            <p className="mb-5 rounded-lg border border-line p-2.5 text-[12px] leading-snug text-ink-dim">
              <span className="font-semibold text-ink">Leverage: </span>{plan.euLeverage}
            </p>
          )}

          {plan.template && (
            <>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-ink-dim uppercase">
                  <Mail size={13} aria-hidden /> {plan.template.label}
                </h3>
                <button
                  type="button"
                  onClick={() => copy(`Subject: ${plan.template.subject}\n\n${plan.template.body}`, 'tpl')}
                  className="flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11px] font-semibold text-ink-dim"
                >
                  {copied === 'tpl' ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                  {copied === 'tpl' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="rounded-lg border border-line bg-surface-2 p-3">
                <p className="mb-2 text-[12px] font-semibold text-ink">{plan.template.subject}</p>
                <pre className="max-h-52 overflow-auto text-[11px] leading-relaxed whitespace-pre-wrap text-ink-dim">
                  {plan.template.body}
                </pre>
              </div>
              <p className="mt-2 text-[11px] text-ink-muted">
                Bracketed values like [userAddress] still need filling in.
              </p>
            </>
          )}
        </div>

        <div className="border-t border-line p-4">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg border border-line py-2.5 text-[13px] font-semibold text-ink"
          >
            Mark as cancellation pending
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

export default function CardGuardDashboard() {
  const [cardId, setCardId] = useState('all');
  const [drawerSub, setDrawerSub] = useState(null);
  const { theme, toggle } = useTheme();

  const visible = useMemo(
    () => (cardId === 'all' ? SUBSCRIPTIONS : SUBSCRIPTIONS.filter((s) => s.cardId === cardId)),
    [cardId]
  );

  const live = visible.filter((s) => s.status !== 'dormant');
  const burnMinor = live.reduce((acc, s) => acc + monthlyEquivalentMinor(s), 0);
  const hikes = live.filter((s) => s.status === 'price_hike');
  const hikeExtra = hikes.reduce(
    (acc, s) => acc + toBamMinor(s.amountMinor - (s.baselineAmountMinor ?? s.amountMinor), s.currency),
    0
  );

  const prevMonth = BURN_HISTORY[BURN_HISTORY.length - 2];
  const prev = cardId === 'all'
    ? Object.values(prevMonth.byCard).reduce((a, b) => a + b, 0)
    : (prevMonth.byCard[cardId] ?? 0);
  const deltaPct = prev ? ((burnMinor - prev) / prev) * 100 : 0;
  const DeltaIcon = deltaPct >= 0 ? TrendingUp : TrendingDown;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-[480px] flex-col bg-page">
      {/* ---- header: the one number this screen leads with ---- */}
      <header className="border-b border-line bg-surface px-4 pt-5 pb-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-ink-dim uppercase">
              <Wallet size={12} aria-hidden /> Monthly burn
            </p>
            <p className="mt-1.5 text-[40px] leading-none font-bold tracking-tight text-ink">
              {fmtMoney(burnMinor, 'BAM', { decimals: 0 })}
            </p>
            <p className="mt-1.5 flex items-center gap-1 text-[12px] text-ink-dim">
              <span
                className={`tnum inline-flex items-center gap-0.5 font-semibold ${
                  deltaPct >= 0 ? 'text-warning' : 'text-good'
                }`}
              >
                <DeltaIcon size={13} strokeWidth={2.5} aria-hidden />
                {Math.abs(deltaPct).toFixed(1)}%
              </span>
              vs last month · {live.length} active
            </p>
          </div>
          <button
            type="button"
            onClick={toggle}
            className="rounded-lg border border-line p-2 text-ink-dim"
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
          </button>
        </div>

        {hikes.length > 0 && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft p-2.5 text-[12px] leading-snug text-ink">
            <TrendingUp size={14} className="mt-px shrink-0 text-warning" aria-hidden />
            <span>
              <span className="font-semibold">{hikes.length} price {hikes.length === 1 ? 'rise' : 'rises'}</span> since
              first charge — costing you an extra{' '}
              <span className="tnum font-semibold">{fmtMoney(hikeExtra, 'BAM')}</span> a month.
            </span>
          </p>
        )}
      </header>

      {/* ---- card filter: one scrolling row, no wrapping ---- */}
      <nav className="no-scrollbar flex gap-2 overflow-x-auto border-b border-line bg-surface px-4 py-2.5" aria-label="Filter by card">
        {CARDS.map((c) => {
          const on = c.id === cardId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCardId(c.id)}
              aria-pressed={on}
              className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap ${
                on ? 'border-accent bg-accent text-accent-ink' : 'border-line bg-surface text-ink-dim'
              }`}
            >
              {c.id === 'all' ? <Wallet size={12} aria-hidden /> : <CreditCard size={12} aria-hidden />}
              {c.short}
              {c.last4 && <span className="tnum opacity-60">·{c.last4}</span>}
            </button>
          );
        })}
      </nav>

      <main className="flex flex-col gap-3 p-4">
        <BurnTrend history={BURN_HISTORY} cardId={cardId} />
        <RenewalTimeline subs={live} onPick={setDrawerSub} />

        {/* ---- subscription ledger: ruled rows, aligned amount column ---- */}
        <section className="overflow-hidden rounded-xl border border-line bg-surface" aria-label="Active subscriptions">
          <div className="flex items-baseline justify-between border-b border-line px-4 py-3">
            <h2 className="text-[13px] font-semibold text-ink">Subscriptions</h2>
            <span className="tnum text-[11px] text-ink-muted">
              {cardId === 'all' ? `${visible.length} total` : `${visible.length} on this card`}
            </span>
          </div>

          {visible.length === 0 ? (
            <p className="flex items-center gap-2 px-4 py-6 text-[13px] text-ink-muted">
              <Inbox size={15} aria-hidden /> Nothing charged to this card yet.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {visible.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => setDrawerSub(s)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-semibold text-ink">{s.merchantName}</p>
                      <p className="truncate text-[11.5px] text-ink-dim">{s.planName}</p>
                      <div className="mt-1.5"><StatusPill status={s.status} /></div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="tnum text-[14px] font-semibold text-ink">{fmtMoney(s.amountMinor, s.currency)}</p>
                      <p className="text-[11px] text-ink-muted">
                        /{s.interval === 'year' ? 'yr' : 'mo'}
                      </p>
                      <p className="tnum mt-1 flex items-center justify-end gap-1 text-[11px] text-ink-dim">
                        <Calendar size={10} aria-hidden />
                        {shortDate(s.nextRenewalDate)}
                      </p>
                    </div>

                    <ChevronRight size={16} className="shrink-0 text-ink-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <StatementImport />

        <p className="px-1 pb-2 text-center text-[11px] leading-relaxed text-ink-muted">
          EUR converted at the BAM peg, 1 € = {BAM_PER_EUR} KM.<br />
          Statement parsing runs entirely on this device.
        </p>
      </main>

      <CancelDrawer sub={drawerSub} onClose={() => setDrawerSub(null)} />
    </div>
  );
}
