'use client';

import { PnlValue } from './pnl-value';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@tp/ui';
import {
  money,
  price as formatPrice,
  signedMoney,
  toneClass,
  toneOf,
  shortUtcTime,
  utcTime,
  volume as formatVolume,
} from '@/lib/format';
import { shortRefs } from '@/lib/refs';
import {
  useCloseAllPositions,
  useClosePosition,
  useModifyPosition,
  useReversePosition,
  type AccountStateResponse,
  type PositionRow,
  type SymbolRow,
} from '@/lib/queries';
import { useRealtime } from '@/lib/realtime-store';
import { OPEN_POSITION_COLUMNS, filterPositions, openPositionRow } from '@/lib/positions-view';
import { BOOK_SORTS, pickBook, sortBook, type BookSort } from '@/lib/book-view';
import { ShortcutAction, needsConfirmation } from '@/lib/shortcuts';
import type { TradingPreferences } from '@/lib/trading-preferences';
import { ExportBar } from './export-bar';
import { InstrumentIcon } from './instrument-icon';
import { Dropdown, MenuItem } from './menu';
import { LevelField, levelEntryFromPrice, type LevelEntry } from './level-field';
import { priceFromEntry, type LevelContext } from '@/lib/level-entry';
import { Button, EmptyState, SideBadge, inputClass } from './primitives';
import { useOutcome } from '@/lib/error-words';
import { useT } from '@/lib/use-locale';

/**
 * Open positions.
 *
 * The rows come from REST; the P&L column comes from the socket. Splitting them
 * that way means a dropped frame makes one number briefly stale instead of
 * making a position disappear from a trader's screen while it is still open.
 */
export function PositionsPanel({
  positions,
  symbols,
  accountId,
  currency,
  snapshot,
  preferences,
  shortcut,
  onShortcutHandled,
}: {
  positions: readonly PositionRow[];
  symbols: readonly SymbolRow[];
  accountId: string | null;
  currency: string;
  snapshot: AccountStateResponse | undefined;
  preferences: TradingPreferences;
  shortcut: { action: ShortcutAction; at: number } | null;
  onShortcutHandled: () => void;
}) {
  const t = useT();
  const outcome = useOutcome();
  const [editing, setEditing] = useState<string | null>(null);
  const livePnl = useRealtime((state) => state.pnl);
  const closeOne = useClosePosition(accountId);
  const closeAll = useCloseAllPositions(accountId);
  const [prompt, setPrompt] = useState<ClosePrompt | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const handledAt = useRef<number>(0);
  /**
   * Ticked rows, for "Close (n)". Kept as ids and re-read against the rows
   * on every render, so a position that closed — by its stop, by the engine,
   * from the phone — drops out of the selection the moment it leaves the
   * list, and the count on the button is always of positions still open.
   */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const selected = useMemo(
    () => positions.filter((position) => ticked.has(position.id)).map((position) => position.id),
    [positions, ticked],
  );
  const toggle = (id: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /**
   * Which position `close` means.
   *
   * The expanded row if there is one, otherwise the only position if there is
   * only one. Anything else is **ambiguous, and ambiguity is not resolved by
   * guessing** — closing the wrong position is not a mistake a trader can undo
   * at the same price. They are told to pick one instead.
   */
  const closeTarget = useMemo(() => {
    if (editing !== null) return positions.find((p) => p.id === editing) ?? null;
    return positions.length === 1 ? (positions[0] ?? null) : null;
  }, [editing, positions]);

  useEffect(() => {
    if (shortcut === null || shortcut.at === handledAt.current) return;

    /**
     * Claimed only when this panel is the one asking.
     *
     * The order ticket listens to the same keystroke, and a panel that marked
     * every Escape handled would swallow the one the other's confirmation was
     * waiting for.
     */
    if (shortcut.action === ShortcutAction.CANCEL) {
      if (prompt === null) return;
      handledAt.current = shortcut.at;
      onShortcutHandled();
      setPrompt(null);
      return;
    }

    if (shortcut.action === ShortcutAction.CONFIRM) {
      if (prompt === null) return;
      handledAt.current = shortcut.at;
      onShortcutHandled();
      void runPromptRef.current();
      return;
    }

    if (shortcut.action !== ShortcutAction.CLOSE && shortcut.action !== ShortcutAction.CLOSE_ALL) {
      return;
    }
    handledAt.current = shortcut.at;
    onShortcutHandled();
    setNotice(null);

    if (shortcut.action === ShortcutAction.CLOSE_ALL) {
      if (positions.length === 0) return;
      // Always asked about, whatever the one-click setting says. See
      // `needsConfirmation`.
      setPrompt({ kind: 'ALL', count: positions.length });
      return;
    }

    if (closeTarget === null) {
      setNotice(positions.length === 0 ? t('pos.nothingToClose') : t('pos.whichOne'));
      return;
    }
    if (needsConfirmation(ShortcutAction.CLOSE, preferences.confirm)) {
      setPrompt({ kind: 'ONE', position: closeTarget });
      return;
    }
    void closeOne
      .mutateAsync({ positionId: closeTarget.id, volume: null })
      .catch((caught: unknown) => setNotice(outcome(caught, t('pos.closeFailed'))));
  }, [
    shortcut,
    closeTarget,
    positions,
    preferences.confirm,
    closeOne,
    onShortcutHandled,
    prompt,
    outcome,
    t,
  ]);

  /**
   * Held in a ref so the keyboard effect can call it without listing it as a
   * dependency — `runPrompt` is redefined on every render, and depending on it
   * would re-run the effect constantly and re-handle the same keystroke.
   */
  const runPromptRef = useRef<() => Promise<void>>(async () => undefined);

  /**
   * The row's own ✕. The same question, under the same setting, as the close
   * key: asked unless the trader has turned confirmations off.
   */
  const askToClose = (position: PositionRow) => {
    setNotice(null);
    if (needsConfirmation(ShortcutAction.CLOSE, preferences.confirm)) {
      setPrompt({ kind: 'ONE', position });
      return;
    }
    void closeOne
      .mutateAsync({ positionId: position.id, volume: null })
      .catch((caught: unknown) => setNotice(outcome(caught, t('pos.closeFailed'))));
  };

  const runPrompt = async () => {
    if (prompt === null) return;
    setPrompt(null);

    if (prompt.kind === 'ONE') {
      await closeOne
        .mutateAsync({ positionId: prompt.position.id, volume: null })
        .catch((caught: unknown) => setNotice(outcome(caught, t('pos.closeFailed'))));
      return;
    }

    /**
     * One command, not a loop.
     *
     * The loop this replaced sent a request per position and swallowed partial
     * failure: a dropped connection halfway through left the rest open under a
     * screen that said the button had been pressed, and nothing recorded that
     * "close everything" had been asked for at all. The server states the
     * intent once and reports each position — including the ones it could not
     * close, and why — which is what the notice below says.
     */
    if (accountId === null) return;
    try {
      const result = await closeAll.mutateAsync(
        prompt.kind === 'SOME' ? { accountId, positionIds: prompt.positionIds } : { accountId },
      );
      // Whatever closed is gone from the list; whatever was refused stays
      // ticked, so the trader can read the notice and press the button again.
      setTicked(new Set(result.refused.map((one) => one.positionId)));
      if (result.refused.length > 0) {
        const [first] = result.refused;
        setNotice(
          result.refused.length === 1
            ? t('pos.closedOneLeft', { closed: result.closed.length, reason: first?.message ?? '' })
            : t('pos.closedSomeLeft', {
                closed: result.closed.length,
                left: result.refused.length,
              }),
        );
      }
    } catch (caught) {
      setNotice(outcome(caught, t('pos.closeAllFailed')));
    }
  };

  runPromptRef.current = runPrompt;

  const specs = useMemo(
    () => Object.fromEntries(symbols.map((symbol) => [symbol.code, symbol])),
    [symbols],
  );
  const snapshotPnl = useMemo(
    () => Object.fromEntries((snapshot?.positions ?? []).map((p) => [p.positionId, p])),
    [snapshot],
  );
  /**
   * Short labels for the reference column, unique within what is on screen.
   * Derived from the rows being shown, so two positions can never read alike.
   */
  const refs = useMemo(() => shortRefs(positions.map((position) => position.id)), [positions]);

  /**
   * The rows on screen: every open position, narrowed by what is typed in
   * the filter. The header checkbox, the count, and the export all read
   * `shown`, so what is selected, counted and written is what is looked at;
   * the selection itself is kept in ids, so a row filtered out of view stays
   * ticked and comes back ticked.
   */
  const [filter, setFilter] = useState('');
  const shown = useMemo(() => filterPositions(positions, filter, refs), [positions, filter, refs]);
  /** The book's own figures, the frame's over the snapshot's, per position. */
  const pnlOf = (id: string): string | null =>
    livePnl[id]?.floatingPnl ?? snapshotPnl[id]?.floatingPnl ?? null;
  const [sort, setSort] = useState<BookSort>('newest');
  /** The filtered rows in the chosen order: newest, P&L either way, or by symbol. */
  const ordered = useMemo(() => {
    const byId = new Map(shown.map((position) => [position.id, position]));
    return sortBook(
      shown.map((position) => ({
        id: position.id,
        symbol: position.symbol,
        floatingPnl: pnlOf(position.id),
        openedAt: position.openedAt,
      })),
      sort,
    ).flatMap((row) => {
      const position = byId.get(row.id);
      return position === undefined ? [] : [position];
    });
    // pnlOf reads livePnl and snapshotPnl, both listed.
  }, [shown, sort, livePnl, snapshotPnl]);
  /** What "close the profitable / losing ones" would close, on the figures on screen. */
  const book = positions.map((position) => ({
    id: position.id,
    symbol: position.symbol,
    floatingPnl: pnlOf(position.id),
    openedAt: position.openedAt,
  }));
  const profitable = pickBook(book, 'profit');
  const losing = pickBook(book, 'loss');
  const exportRows = useMemo(
    () =>
      shown.map((position) => {
        const live = livePnl[position.id];
        const fallback = snapshotPnl[position.id];
        return openPositionRow(position, {
          currentPrice: live?.currentPrice ?? fallback?.currentPrice ?? null,
          floatingPnl: live?.floatingPnl ?? fallback?.floatingPnl ?? null,
          netPnl: live?.netPnl ?? fallback?.netPnl ?? null,
        });
      }),
    [shown, livePnl, snapshotPnl],
  );

  if (positions.length === 0) {
    return (
      <>
        {notice === null ? null : <Notice text={notice} onDismiss={() => setNotice(null)} />}
        <EmptyState art="positions">{t('empty.positions')}</EmptyState>
      </>
    );
  }

  return (
    <>
      {notice === null ? null : <Notice text={notice} onDismiss={() => setNotice(null)} />}
      {prompt === null ? null : (
        <ConfirmClose
          prompt={prompt}
          onConfirm={() => void runPrompt()}
          onCancel={() => setPrompt(null)}
        />
      )}
      <ExportBar
        label={
          filter.trim() === ''
            ? t(positions.length === 1 ? 'pos.countOne' : 'pos.countMany', {
                count: positions.length,
              })
            : t('pos.shownOf', { shown: shown.length, total: positions.length })
        }
        filename="open-positions"
        columns={OPEN_POSITION_COLUMNS}
        rows={exportRows}
        actions={
          /* The book's own actions, as TradeLocker keeps them under one
             "Close all ▾": all of it, the part in profit, or the part at a
             loss — each asked before it is sent. */
          <Dropdown
            align="end"
            disabled={closeAll.isPending}
            buttonClassName="flex h-7 items-center gap-1 rounded-md border border-terminal-short/40 px-2.5 text-caption font-medium text-terminal-short transition-colors hover:bg-terminal-short/10 disabled:opacity-40"
            testId="close-menu"
            label={
              <>
                {t('pos.closeAllCount', { count: positions.length })}
                <span aria-hidden className="text-micro">
                  ▾
                </span>
              </>
            }
          >
            {(close) => (
              <>
                <MenuItem
                  disabled={profitable.length === 0}
                  onSelect={() => {
                    close();
                    setNotice(null);
                    setPrompt({ kind: 'SOME', positionIds: profitable });
                  }}
                >
                  {t('pos.closeProfitable', { count: profitable.length })}
                </MenuItem>
                <MenuItem
                  disabled={losing.length === 0}
                  onSelect={() => {
                    close();
                    setNotice(null);
                    setPrompt({ kind: 'SOME', positionIds: losing });
                  }}
                >
                  {t('pos.closeLosing', { count: losing.length })}
                </MenuItem>
                <MenuItem
                  tone="danger"
                  onSelect={() => {
                    close();
                    setNotice(null);
                    setPrompt({ kind: 'ALL', count: positions.length });
                  }}
                >
                  {t('pos.closeAllCount', { count: positions.length })}
                </MenuItem>
              </>
            )}
          </Dropdown>
        }
      >
        <input
          className={cn(inputClass, 'tp-ctl-sm w-44 font-sans')}
          placeholder={t('pos.filterPlaceholder')}
          aria-label={t('pos.filter')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setFilter('');
          }}
        />
        <label className="flex items-center gap-1.5 text-caption text-terminal-muted">
          {t('pos.sort')}
          <select
            className="tp-ctl-sm border border-terminal-border bg-terminal-bg text-terminal-text"
            value={sort}
            onChange={(event) => setSort(event.target.value as BookSort)}
          >
            {BOOK_SORTS.map((one) => (
              <option key={one} value={one}>
                {t(`pos.sort.${one}`)}
              </option>
            ))}
          </select>
        </label>
      </ExportBar>
      {selected.length === 0 ? null : (
        <div
          className="flex items-center gap-3 border-b border-terminal-border bg-terminal-raised/40 px-3 py-1.5"
          data-testid="selection-bar"
        >
          <span className="text-caption text-terminal-muted">
            {t('pos.selectedOf', { selected: selected.length, total: positions.length })}
          </span>
          <Button
            variant="danger"
            size="sm"
            disabled={closeAll.isPending}
            onClick={() => {
              setNotice(null);
              setPrompt({ kind: 'SOME', positionIds: selected });
            }}
          >
            {t('pos.closeSelected', { count: selected.length })}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setTicked(new Set())}>
            {t('pos.clear')}
          </Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[42rem] border-collapse whitespace-nowrap text-xs">
          <thead className="sticky top-0 z-10 bg-terminal-surface">
            <tr className="border-b border-terminal-border text-start text-label text-terminal-muted">
              <th className="px-2 py-1.5 font-medium">
                <input
                  type="checkbox"
                  aria-label={t('pos.selectAll')}
                  checked={shown.length > 0 && shown.every((p) => ticked.has(p.id))}
                  onChange={(event) =>
                    setTicked((current) => {
                      const next = new Set(current);
                      for (const p of shown) {
                        if (event.target.checked) next.add(p.id);
                        else next.delete(p.id);
                      }
                      return next;
                    })
                  }
                />
              </th>
              <th className="px-2 py-1.5 font-medium">{t('col.symbol')}</th>
              <th className="px-2 py-1.5 font-medium">{t('col.side')}</th>
              <th className="px-2 py-1.5 text-end font-medium">{t('col.entry')}</th>
              <th className="px-2 py-1.5 text-end font-medium">{t('col.current')}</th>
              <th className="px-2 py-1.5 text-end font-medium">{t('col.sl')}</th>
              <th className="px-2 py-1.5 text-end font-medium">{t('col.tp')}</th>
              <th className="px-2 py-1.5 text-end font-medium">{t('pos.pnl')}</th>
              <th className="px-2 py-1.5 text-end font-medium" title={t('pos.netTitle')}>
                {t('pos.netPnl')}
              </th>
              <th className="px-2 py-1.5 text-end font-medium">{t('col.openedUtc')}</th>
              <th className="px-3 py-1.5 text-end font-medium">{t('col.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-3 py-3 text-caption text-terminal-muted">
                  {t('pos.noMatch', { filter: filter.trim() })}
                </td>
              </tr>
            ) : null}
            {ordered.map((position) => {
              const spec = specs[position.symbol];
              const precision = spec?.pricePrecision ?? 2;
              const live = livePnl[position.id];
              const fallback = snapshotPnl[position.id];
              const pnl = live?.floatingPnl ?? fallback?.floatingPnl ?? null;
              // Also from the server. Net is the mark less the commission and swap
              // already charged to this position — not a projection of the round
              // trip, and not something the browser subtracts for itself.
              const netPnl = live?.netPnl ?? fallback?.netPnl ?? null;
              const current = live?.currentPrice ?? fallback?.currentPrice ?? position.currentPrice;
              const stale = live?.stale ?? fallback?.stale ?? false;
              const ref = refs.get(position.id) ?? position.id;

              return (
                <Fragment key={position.id}>
                  <tr className="border-t border-terminal-border/60 transition-colors hover:bg-terminal-raised">
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={t('pos.selectOne', {
                          ref,
                          symbol: position.symbol,
                        })}
                        checked={ticked.has(position.id)}
                        onChange={() => toggle(position.id)}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <span className="flex items-center gap-2">
                        <span className="flex w-8 shrink-0 justify-center">
                          <InstrumentIcon code={position.symbol} size={20} />
                        </span>
                        <span className="font-semibold text-terminal-text">{position.symbol}</span>
                        <CopyRef full={position.id} label={ref} />
                      </span>
                    </td>
                    <td className="px-2 py-1">
                      <span className="inline-flex items-center gap-1.5">
                        <SideBadge side={position.side} />
                        <span className="numeric text-terminal-text">
                          {formatVolume(position.volume)}
                        </span>
                      </span>
                    </td>
                    <td className="numeric px-2 py-1 text-end text-terminal-muted">
                      {formatPrice(position.entryPrice, precision)}
                    </td>
                    <td
                      className={cn(
                        'numeric px-2 py-1 text-end',
                        stale ? 'text-terminal-warning' : 'text-terminal-text',
                      )}
                      title={stale ? t('pos.stale') : undefined}
                    >
                      {formatPrice(current, precision)}
                    </td>
                    <td className="px-1 py-1 text-end">
                      <LevelCell
                        value={
                          position.stopLoss === null
                            ? null
                            : formatPrice(position.stopLoss, precision)
                        }
                        label={t('pos.setStop', { ref, symbol: position.symbol })}
                        onOpen={() => setEditing(position.id)}
                      />
                      {position.trailingStopDistance === null ? null : (
                        <span
                          className="me-1 text-micro text-terminal-warning"
                          title={t('pos.trailing')}
                        >
                          {t('pos.trl')}
                        </span>
                      )}
                    </td>
                    <td className="px-1 py-1 text-end">
                      <LevelCell
                        value={
                          position.takeProfit === null
                            ? null
                            : formatPrice(position.takeProfit, precision)
                        }
                        label={t('pos.setTarget', { ref, symbol: position.symbol })}
                        onOpen={() => setEditing(position.id)}
                      />
                    </td>
                    <td className="px-2 py-1 text-end">
                      <PnlValue
                        value={pnl}
                        currency={currency}
                        className="px-1 text-sm font-semibold"
                      />
                    </td>
                    <td
                      className={cn('numeric px-2 py-1 text-end', toneClass[toneOf(netPnl)])}
                      title={t('pos.netTitle')}
                    >
                      {signedMoney(netPnl, currency)}
                    </td>
                    <td
                      className="numeric px-2 py-1 text-end text-terminal-muted"
                      title={`${utcTime(position.openedAt)} UTC`}
                    >
                      {shortUtcTime(position.openedAt)}
                    </td>
                    <td className="py-1 pe-2 ps-3">
                      <span className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          onClick={() => setEditing(editing === position.id ? null : position.id)}
                          size="sm"
                        >
                          {editing === position.id ? t('pos.closePanel') : t('pos.manage')}
                        </Button>
                        <button
                          type="button"
                          className="tp-ctl-sm tp-ctl-icon text-terminal-muted transition-colors hover:bg-terminal-short/10 hover:text-terminal-short disabled:opacity-50"
                          aria-label={t('pos.closeRow', { ref, symbol: position.symbol })}
                          title={t('pos.closeRow', { ref, symbol: position.symbol })}
                          disabled={closeOne.isPending || closeAll.isPending}
                          onClick={() => askToClose(position)}
                        >
                          <svg
                            aria-hidden
                            viewBox="0 0 16 16"
                            className="h-4 w-4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                          >
                            <path d="m4.5 4.5 7 7m0-7-7 7" />
                          </svg>
                        </button>
                      </span>
                    </td>
                  </tr>
                  {editing === position.id ? (
                    <tr className="border-t border-terminal-border/60">
                      <td colSpan={11} className="bg-terminal-bg px-3 py-3">
                        <dl className="numeric mb-3 flex flex-wrap gap-x-6 gap-y-1 text-caption">
                          {[
                            [
                              t('pos.margin'),
                              money(position.margin, currency),
                              t('pos.marginTitle'),
                            ],
                            [
                              t('pos.comm'),
                              money(position.commission, currency),
                              t('pos.commTitle'),
                            ],
                            [t('col.swap'), money(position.swap, currency), undefined],
                            [t('col.openedUtc'), utcTime(position.openedAt), undefined],
                          ].map(([label, value, title]) => (
                            <div key={label} className="flex items-baseline gap-1.5" title={title}>
                              <dt className="text-terminal-muted">{label}</dt>
                              <dd className="text-terminal-text">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        <PositionEditor
                          position={position}
                          spec={spec}
                          accountId={accountId}
                          currency={currency}
                          equity={snapshot?.equity ?? null}
                          onDone={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * A stop or a target in the table: its price, or an invitation to set one.
 * Either way a press opens the position's editor, where levels are changed.
 */
function LevelCell({
  value,
  label,
  onOpen,
}: {
  value: string | null;
  label: string;
  onOpen: () => void;
}) {
  const t = useT();
  const shown = value ?? `+ ${t('pos.add')}`;
  return (
    <button
      type="button"
      title={label}
      aria-label={`${shown}. ${label}`}
      onClick={onOpen}
      className={cn(
        'tp-ctl-sm numeric px-1.5 transition-colors hover:bg-terminal-border/60 hover:text-terminal-text',
        value === null ? 'text-label text-terminal-muted' : 'text-terminal-text',
      )}
    >
      {shown}
    </button>
  );
}

/**
 * The reference column.
 *
 * A prefix is what fits; the full identifier is what support needs. Clicking
 * copies the whole thing, and the button says so afterwards rather than
 * silently succeeding.
 */
function CopyRef({ full, label }: { full: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const t = useT();

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      type="button"
      title={t('pos.copyTitle', { ref: full })}
      className="tp-ctl-sm px-1 text-label text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
      onClick={() => {
        // Clipboard access is refused in insecure contexts and by some
        // policies. A reference that cannot be copied is still readable in the
        // tooltip, so a failure here is not worth an error banner — but it must
        // not claim to have copied either.
        void navigator.clipboard
          ?.writeText(full)
          .then(() => setCopied(true))
          .catch(() => setCopied(false));
      }}
    >
      {copied ? t('pos.copied') : label}
    </button>
  );
}

type ClosePrompt =
  | { kind: 'ONE'; position: PositionRow }
  | { kind: 'ALL'; count: number }
  | { kind: 'SOME'; positionIds: readonly string[] };

function Notice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onDismiss}
      className="w-full border-b border-terminal-border bg-terminal-raised/60 px-3 py-1 text-start text-caption text-terminal-warning"
    >
      {text} — {t('pos.dismiss')}
    </button>
  );
}

/**
 * The question asked before a keyboard close.
 *
 * It names what will happen — this position, or this many positions — rather
 * than asking whether the trader is sure. "Are you sure?" is answerable without
 * reading it; "Close all 4 positions?" is not.
 */
function ConfirmClose({
  prompt,
  onConfirm,
  onCancel,
}: {
  prompt: ClosePrompt;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-3 border-b border-terminal-warning/50 bg-terminal-warning/10 px-3 py-2">
      <span className="text-caption text-terminal-text">
        {prompt.kind === 'ALL'
          ? t(prompt.count === 1 ? 'pos.confirm.allOne' : 'pos.confirm.allMany', {
              count: prompt.count,
            })
          : prompt.kind === 'SOME'
            ? t(prompt.positionIds.length === 1 ? 'pos.confirm.someOne' : 'pos.confirm.someMany', {
                count: prompt.positionIds.length,
              })
            : t('pos.confirm.one', {
                volume: formatVolume(prompt.position.volume),
                symbol: prompt.position.symbol,
              })}
      </span>
      <Button variant="danger" onClick={onConfirm} size="sm">
        {t('pos.close')}
      </Button>
      <Button variant="ghost" onClick={onCancel} size="sm">
        {t('wallet.cancel')}
      </Button>
    </div>
  );
}

/**
 * Per-position actions.
 *
 * Each action is a separate request with its own idempotency key, and each
 * reports its own failure. A failed partial close must not leave the trader
 * believing a modify succeeded, so nothing here is batched.
 */
export function PositionEditor({
  position,
  spec,
  accountId,
  currency,
  equity,
  onDone,
}: {
  position: PositionRow;
  spec: SymbolRow | undefined;
  accountId: string | null;
  currency: string;
  equity: string | null;
  onDone: () => void;
}) {
  const [partial, setPartial] = useState('');
  const [stopLoss, setStopLoss] = useState<LevelEntry>(() =>
    levelEntryFromPrice(position.stopLoss),
  );
  const [takeProfit, setTakeProfit] = useState<LevelEntry>(() =>
    levelEntryFromPrice(position.takeProfit),
  );
  const [trailing, setTrailing] = useState(position.trailingStopDistance ?? '');
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const outcome = useOutcome();

  /**
   * The levels in the trader's unit, resolved to the prices the API takes.
   * A field that is typed into but does not resolve yet — "12." as a
   * distance, money on an instrument the browser cannot convert — holds the
   * button, rather than sending the level the position already has as if it
   * were the one just typed.
   */
  const levelContext = (kind: 'STOP_LOSS' | 'TAKE_PROFIT'): LevelContext | null =>
    spec === undefined
      ? null
      : {
          spec,
          side: position.side,
          kind,
          volume: position.volume,
          entryPrice: position.entryPrice,
          accountCurrency: currency,
          equity,
        };
  const stopContext = levelContext('STOP_LOSS');
  const targetContext = levelContext('TAKE_PROFIT');
  const resolvedStop = resolveEntry(stopLoss, stopContext);
  const resolvedTarget = resolveEntry(takeProfit, targetContext);
  const levelsIncomplete =
    (stopLoss.text.trim() !== '' && resolvedStop === null) ||
    (takeProfit.text.trim() !== '' && resolvedTarget === null);

  const close = useClosePosition(accountId);
  const modify = useModifyPosition(accountId);
  const reverse = useReversePosition(accountId);

  const busy = close.isPending || modify.isPending || reverse.isPending;

  const run = async (action: () => Promise<unknown>, done: boolean) => {
    setError(null);
    try {
      await action();
      if (done) onDone();
    } catch (caught) {
      setError(outcome(caught, t('pos.requestFailed')));
    }
  };

  return (
    /*
     * Two groups on one line where there is room: closing on the left, the
     * levels on the right, a hairline between them. Fields at the terminal's
     * small size, the same as the chart's stop-and-target box, so the two
     * ways of editing a position look like one product.
     */
    <div
      className="flex flex-wrap items-end gap-x-4 gap-y-3 lg:items-start [&_input]:py-1 [&_input]:text-caption [&_select]:py-1 [&_select]:text-caption"
      data-testid="position-editor"
    >
      <div className="flex flex-wrap items-end gap-1.5 lg:mt-5">
        <Button
          variant="danger"
          disabled={busy}
          onClick={() =>
            void run(() => close.mutateAsync({ positionId: position.id, volume: null }), true)
          }
        >
          {t('pos.closeVolume', { volume: formatVolume(position.volume) })}
        </Button>

        <div className="flex items-end gap-1">
          <input
            className={cn(inputClass, 'w-20')}
            placeholder={`≤ ${position.volume}`}
            inputMode="decimal"
            value={partial}
            onChange={(event) => setPartial(event.target.value)}
          />
          <Button
            variant="neutral"
            disabled={busy || partial.trim() === ''}
            onClick={() =>
              void run(
                () => close.mutateAsync({ positionId: position.id, volume: partial.trim() }),
                false,
              )
            }
          >
            {t('pos.closePart')}
          </Button>
        </div>

        <Button
          variant="neutral"
          disabled={busy}
          onClick={() => void run(() => reverse.mutateAsync({ positionId: position.id }), true)}
          title={t('pos.reverseTitle')}
        >
          {t('pos.reverse')}
        </Button>
      </div>

      <span aria-hidden className="hidden mt-5 h-8 w-px bg-terminal-border xl:block" />

      <div className="flex flex-wrap items-end gap-1.5 lg:items-start lg:[&_input]:w-24">
        <LevelField
          label={t('ticket.stopLoss')}
          context={stopContext}
          entry={stopLoss}
          onChange={setStopLoss}
        />
        <LevelField
          label={t('ticket.takeProfit')}
          context={targetContext}
          entry={takeProfit}
          onChange={setTakeProfit}
        />
        <LabelledInput
          label={t('ticket.trailing')}
          value={trailing}
          onChange={setTrailing}
          title={t('pos.trailingTitle')}
        />
        <Button
          variant="primary"
          className="lg:mt-5"
          disabled={busy || levelsIncomplete}
          title={levelsIncomplete ? t('pos.levelUnresolved') : undefined}
          onClick={() =>
            void run(
              () =>
                modify.mutateAsync({
                  positionId: position.id,
                  // An empty field clears the level; the API distinguishes null
                  // from omitted, so clearing is explicit rather than implied.
                  stopLoss: resolvedStop,
                  takeProfit: resolvedTarget,
                  trailingStopDistance: trailing.trim() === '' ? null : trailing.trim(),
                }),
              false,
            )
          }
        >
          {t('pos.applyLevels')}
        </Button>
      </div>

      {spec === undefined ? null : (
        <p className="basis-full text-label text-terminal-muted">
          {t('pos.tick', { tick: spec.tickSize })}
        </p>
      )}

      {error === null ? null : (
        <p className="basis-full text-caption text-terminal-short">{error}</p>
      )}
    </div>
  );
}

/** The price an entry resolves to; `null` for an empty or unresolved one. */
function resolveEntry(entry: LevelEntry, context: LevelContext | null): string | null {
  if (entry.text.trim() === '') return null;
  if (context === null) return entry.mode === 'price' ? entry.text.trim() : null;
  return priceFromEntry(entry.mode, entry.text, context);
}

function LabelledInput({
  label,
  value,
  onChange,
  title,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  title?: string;
}) {
  return (
    <label className="block" title={title}>
      <span className="mb-1 block text-label text-terminal-muted">{label}</span>
      <input
        className={cn(inputClass, 'w-32')}
        placeholder="—"
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}
