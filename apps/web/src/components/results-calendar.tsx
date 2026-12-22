'use client';

import { useMemo, useState } from 'react';
import { cn } from '@tp/ui';
import { toDecimal } from '@tp/financial-core';
import { money, price, signedMoney, toneClass, toneOf } from '@/lib/format';
import { useSymbols, useTrades } from '@/lib/queries';
import { dayOf, monthWeeks, resultsByDay, shiftMonth } from '@/lib/trade-results';
import { useT } from '@/lib/use-locale';
import { SymbolMark } from './instrument-icon';
import { Panel, SideBadge } from './primitives';

/** The most trades one read carries; past it the older months are not all here. */
const READ = 200;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * The trader's month, a day to a square.
 *
 * What a trading journal is kept for: which days made money, which gave it
 * back, and whether the week as a whole was worth it. A square's colour is the
 * day's result and its depth how large that was beside the month's largest;
 * the figure is printed on it, so the colour is never the only way to read it.
 * The end of each row is the week. Pressing a day lists its trades underneath.
 */
export function ResultsCalendar({
  accountId,
  currency,
  timeZone,
}: {
  accountId: string | null;
  currency: string;
  timeZone: string;
}) {
  const t = useT();
  const query = useTrades(accountId);
  const symbols = useSymbols();
  const trades = useMemo(() => query.data ?? [], [query.data]);
  const today = dayOf(new Date().toISOString(), timeZone);
  const days = useMemo(() => resultsByDay(trades, timeZone), [trades, timeZone]);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);

  const weeks = monthWeeks(month);
  const inMonth = [...days].filter(([day]) => day.startsWith(month));
  const net = inMonth.reduce((sum, [, day]) => sum.plus(toDecimal(day.net)), toDecimal(0));
  // Depth of colour only; the money printed is the decimal sum.
  const largest = Math.max(1, ...inMonth.map(([, day]) => Math.abs(Number(day.net))));
  const oldest = trades.reduce<string | null>((first, trade) => {
    const day = dayOf(trade.exitTime, timeZone);
    return first === null || day < first ? day : first;
  }, null);
  const partial = trades.length >= READ && oldest !== null && month <= oldest.slice(0, 7);
  const list =
    picked === null
      ? []
      : trades
          .filter((trade) => dayOf(trade.exitTime, timeZone) === picked)
          .sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));
  const go = (by: number) => {
    setPicked(null);
    setMonth(shiftMonth(month, by));
  };
  const title = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));

  return (
    <Panel
      page
      title={t('journal.title')}
      actions={
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={oldest === null || month <= oldest.slice(0, 7)}
            aria-label={t('journal.previous')}
            className="tp-ctl-sm tp-ctl-icon text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text disabled:opacity-30"
          >
            <Chevron back />
          </button>
          <span className="min-w-28 text-center text-caption font-semibold text-terminal-text">
            {title}
          </span>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={month >= today.slice(0, 7)}
            aria-label={t('journal.next')}
            className="tp-ctl-sm tp-ctl-icon text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text disabled:opacity-30"
          >
            <Chevron />
          </button>
        </div>
      }
    >
      <div className="p-4" data-testid="results-calendar">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span
            className={cn('numeric text-xl font-semibold', toneClass[toneOf(net.toFixed(2))])}
            data-testid="calendar-net"
          >
            {signedMoney(net.toFixed(2), currency)}
          </span>
          <span className="text-caption text-terminal-muted">
            {t('journal.monthLine', {
              days: inMonth.length,
              won: inMonth.filter(([, day]) => toneOf(day.net) === 'profit').length,
            })}
          </span>
        </div>
        <table className="w-full table-fixed border-separate border-spacing-1">
          <thead>
            <tr>
              {WEEKDAYS.map((day) => (
                <th
                  key={day}
                  className="pb-1 text-center text-label font-medium text-terminal-muted"
                >
                  {t(`journal.${day}`)}
                </th>
              ))}
              <th className="hidden pb-1 pe-1 text-end text-label font-medium text-terminal-muted sm:table-cell">
                {t('journal.week')}
              </th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, index) => {
              const traded = week.flatMap((day) => {
                const result = day === null ? undefined : days.get(day);
                return result === undefined ? [] : [result];
              });
              const total = traded
                .reduce((sum, day) => sum.plus(toDecimal(day.net)), toDecimal(0))
                .toFixed(2);
              return (
                <tr key={index}>
                  {week.map((day, column) =>
                    day === null ? (
                      <td key={column} />
                    ) : (
                      <td key={day} className="p-0">
                        <Day
                          day={day}
                          today={day === today}
                          ahead={day > today}
                          net={days.get(day)?.net ?? null}
                          count={days.get(day)?.trades ?? 0}
                          depth={Math.abs(Number(days.get(day)?.net ?? 0)) / largest}
                          currency={currency}
                          picked={picked === day}
                          onPick={() => setPicked(picked === day ? null : day)}
                        />
                      </td>
                    ),
                  )}
                  <td className="hidden pe-1 text-end align-middle sm:table-cell">
                    {traded.length === 0 ? null : (
                      <span
                        className={cn(
                          'numeric text-caption font-semibold',
                          toneClass[toneOf(total)],
                        )}
                      >
                        {compact(total)}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {partial ? (
          <p className="mt-2 text-caption text-terminal-muted">
            {t('journal.partial', { count: READ })}
          </p>
        ) : null}

        {picked === null ? null : (
          <div
            className="tp-enter mt-3 rounded-lg bg-terminal-raised p-3"
            data-testid="calendar-day"
          >
            <p className="mb-2 text-caption font-semibold text-terminal-text">
              {`${picked}, ${t(list.length === 1 ? 'journal.trade' : 'journal.trades', { count: list.length })}`}
            </p>
            <ul className="space-y-1.5">
              {list.map((trade) => {
                const precision =
                  symbols.data?.find((row) => row.code === trade.symbol)?.pricePrecision ?? 2;
                return (
                  <li
                    key={trade.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption"
                  >
                    <SymbolMark code={trade.symbol} />
                    <SideBadge side={trade.side} />
                    <span className="numeric text-terminal-muted">
                      {price(trade.entryPrice, precision)} → {price(trade.exitPrice, precision)}
                    </span>
                    <span
                      className={cn(
                        'numeric ms-auto font-semibold',
                        toneClass[toneOf(trade.netPnl)],
                      )}
                    >
                      {signedMoney(trade.netPnl, currency)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** `+$1.2K`, for a square two figures wide; the full amount is in its name. */
function compact(value: string): string {
  const size = Math.abs(Number(value));
  const text =
    size >= 10_000
      ? `${(size / 1000).toFixed(0)}K`
      : size >= 1000
        ? `${(size / 1000).toFixed(1)}K`
        : size.toFixed(0);
  return `${value.startsWith('-') ? '-' : '+'}${text}`;
}

function Day({
  day,
  today,
  ahead,
  net,
  count,
  depth,
  currency,
  picked,
  onPick,
}: {
  day: string;
  today: boolean;
  ahead: boolean;
  net: string | null;
  count: number;
  depth: number;
  currency: string;
  picked: boolean;
  onPick: () => void;
}) {
  const t = useT();
  const number = String(Number(day.slice(8)));
  const face =
    'flex h-14 w-full flex-col justify-between rounded-md p-1.5 text-start sm:h-16 sm:p-2';
  if (net === null) {
    return (
      <div
        className={cn(
          face,
          'text-label',
          ahead ? 'text-terminal-muted/60' : 'bg-terminal-raised/60 text-terminal-muted',
          today && 'ring-1 ring-inset ring-terminal-accent',
        )}
      >
        <span className="numeric">{number}</span>
      </div>
    );
  }
  const loss = net.startsWith('-');
  const trades = t(count === 1 ? 'journal.trade' : 'journal.trades', { count });
  // Between a wash and a tint: the words on it keep 4.5:1 at the deepest.
  const strength = Math.round(9 + Math.min(depth, 1) * 15);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={picked}
      aria-label={t('journal.dayName', { day, net: signedMoney(net, currency), trades })}
      title={money(net, currency)}
      className={cn(
        face,
        'text-label transition-transform hover:-translate-y-px',
        today && 'ring-1 ring-inset ring-terminal-accent',
        picked && 'ring-2 ring-inset ring-terminal-text',
      )}
      style={{
        background: `color-mix(in srgb, var(--color-terminal-${loss ? 'short' : 'long'}) ${strength}%, var(--color-terminal-surface))`,
      }}
    >
      <span className="numeric flex w-full items-baseline justify-between text-terminal-text">
        {number}
        <span className="hidden text-micro lg:inline">{trades}</span>
      </span>
      <span className={cn('numeric text-caption font-semibold sm:text-sm', toneClass[toneOf(net)])}>
        {compact(net)}
      </span>
    </button>
  );
}

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={back ? 'rtl:-scale-x-100' : '-scale-x-100 rtl:scale-x-100'}
    >
      <path d="m15 6-6 6 6 6" />
    </svg>
  );
}
