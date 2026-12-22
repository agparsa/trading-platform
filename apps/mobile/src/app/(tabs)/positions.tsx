import { useRouter } from 'expo-router';
import { toDecimal } from '@tp/financial-core';
import { heldFor } from '../../lib/history-view';
import { showPrice, usePrecisions } from '../../lib/precisions';
import { groupDigits } from '../../lib/format';
import { pointsBetween } from '../../lib/price';
import {
  bookSymbols,
  filterBook,
  nextSort,
  pickBook,
  sortBook,
  type BookSort,
} from '../../lib/book-view';
import { boxTitle, listRow, listRowFirst, listRowLast, raised, sunken } from '../../lib/surfaces';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSession } from '../../lib/session';
import { useAccounts } from '../../lib/accounts';
import { useLiveBook } from '../../lib/live';
import { applyPnl } from '../../lib/live-book';
import {
  Button,
  Empty,
  ErrorNote,
  Input,
  InstrumentBadge,
  Screen,
  SideTag,
} from '../../components/ui';
import { describePatch, protectionLine, protectivePatch } from '../../lib/protective-levels';
import {
  closeAllBody,
  closeAllKey,
  closeAllQuestion,
  closeAllReport,
  stillSelected,
  toggleSelected,
  type CloseAllOutcome,
  type CloseAllReport,
} from '../../lib/close-all';
import { PnlText } from '../../components/pnl-text';
import { formatSigned, theme, themedStyles } from '../../lib/theme';
import { useT } from '../../lib/i18n';
import { refusalText, type Translate } from '../../lib/messages';

interface Position {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  entryPrice: string;
  currentPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  trailingStopDistance: string | null;
  /** Marked by the server. Null when no fresh price exists — never '0'. */
  floatingPnl: string | null;
  netFloatingPnl: string | null;
  stale: boolean | null;
  openedAt: string;
}

export default function Positions(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const router = useRouter();
  const precisions = usePrecisions();
  // The account whose book this is — the one the trader chose, as on every tab.
  const { selected: account } = useAccounts();
  const live = useLiveBook();
  const [loaded, setPositions] = useState<Position[] | null>(null);
  /**
   * The rows REST returned, marked by the newest P&L frame. The list itself
   * — which positions exist — comes only from REST, refetched when a frame
   * says it changed; the figures on each row follow the server's valuation.
   */
  const positions = applyPnl(loaded, account === null ? undefined : live.pnl[account.id]);
  /**
   * The whole book's floating result, summed exactly. Null when any position
   * has no price: a total that silently left one out would be wrong.
   */
  // Read at render; the book re-renders on every P&L frame, so the holding
  // times stay current without a timer of their own.
  const now = Date.now();
  const bookPnl = useMemo(() => {
    const rows = positions ?? [];
    if (rows.length === 0 || rows.some((row) => row.floatingPnl === null)) return null;
    return rows
      .reduce((sum, row) => sum.plus(toDecimal(row.floatingPnl ?? '0')), toDecimal(0))
      .toFixed(2);
  }, [positions]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** The position awaiting a second press. §43: closing is irreversible. */
  const [closing, setClosing] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** The card opened to its actions; one at a time. */
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ stopLoss: '', takeProfit: '' });
  const [busy, setBusy] = useState(false);
  /**
   * The close-all question while it is on screen, with the key minted when it
   * was asked — so a second tap or a retry is the same command, and asking
   * again after cancelling is a new one. See `closeAllKey`.
   */
  const [closingAll, setClosingAll] = useState<{
    key: string;
    count: number;
    /** The ticked positions this question is about; `null` is the whole book. */
    positionIds: string[] | null;
    /** Why these: ticked by hand, or picked as the profitable or the losing ones. */
    kind: 'all' | 'selected' | 'profit' | 'loss';
  } | null>(null);
  const [allReport, setAllReport] = useState<CloseAllReport | null>(null);
  /** The close choices (all / profitable / losing) while they are on screen. */
  const [closeMenu, setCloseMenu] = useState(false);
  const [sort, setSort] = useState<BookSort>('newest');
  const [symbolFilter, setSymbolFilter] = useState<string | null>(null);
  /** A partial close being typed: which position, and how much of it. */
  const [partial, setPartial] = useState<{ id: string; volume: string } | null>(null);
  /** "Close (n)": ticked rows, counted only while they are still open. */
  const [ticked, setTicked] = useState<string[]>([]);
  const selected = stillSelected(ticked, positions ?? []);
  /** What the list shows: narrowed to one symbol if chosen, in the chosen order. */
  const symbols = bookSymbols(positions ?? []);
  const shownSymbol = symbolFilter !== null && symbols.includes(symbolFilter) ? symbolFilter : null;
  const view = sortBook(filterBook(positions ?? [], shownSymbol), sort);
  /** Asks before closing a group: the whole book, or its profitable or losing part. */
  const askClose = (kind: 'all' | 'profit' | 'loss') => {
    const ids = kind === 'all' ? null : pickBook(positions ?? [], kind);
    setCloseMenu(false);
    setAllReport(null);
    setClosingAll({
      key: closeAllKey(account?.id ?? 'none', Date.now(), Math.random().toString(36).slice(2)),
      count: ids === null ? (positions ?? []).length : ids.length,
      positionIds: ids,
      kind,
    });
  };

  /**
   * The open book of the selected account.
   *
   * The server lists positions per account and refuses a request that does not
   * name one. This asked for `/positions` alone, was refused every time, and
   * the tab showed "Could not refresh positions" to everybody who opened it —
   * found by `pnpm smoke:contracts`, which makes each client call as written.
   */
  const load = useCallback(async () => {
    try {
      if (account === null) {
        setPositions([]);
        return;
      }
      setPositions(await api.get<Position[]>('/positions', { query: { accountId: account.id } }));
      setError(null);
    } catch {
      setError(t('positions.refreshFailed'));
    }
  }, [api, account, t]);

  useEffect(() => {
    void load();
  }, [load, live.versions.positions]);

  /**
   * Closes a position, after it has been confirmed.
   *
   * The confirmation is not politeness. A close is irreversible, it realises
   * whatever the P&L happens to be at that instant, and a mistap on a phone in
   * a pocket is a real way to lose money. The confirmation row shows the
   * position and its current P&L, so the number being realised is on screen at
   * the moment the trader agrees to realise it.
   */
  const close = async (position: Position) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(
        `/positions/${position.id}/close`,
        {},
        { idempotencyKey: `close:${position.id}` },
      );
      setClosing(null);
      await load();
    } catch (caught) {
      setError(refusalText(caught, 'positions.closeFailed', t));
    } finally {
      setBusy(false);
    }
  };

  /** Closes part of a position: the volume typed, the rest stays open. */
  const closePart = async (position: Position, volume: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(
        `/positions/${position.id}/close`,
        { volume },
        { idempotencyKey: `close-part:${position.id}:${volume}:${Date.now()}` },
      );
      setPartial(null);
      await load();
    } catch (caught) {
      setError(refusalText(caught, 'positions.closeFailed', t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Every open position on the account, as one server command.
   *
   * Not a loop of the single close above: the server states the intent once,
   * closes largest-margin first, and reports each position — including the
   * ones it could not close, and why — which is what the report says.
   */
  const closeAll = async () => {
    if (account === null || closingAll === null) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await api.post<CloseAllOutcome>(
        '/positions/close-all',
        closeAllBody(account.id, closingAll.positionIds),
        { idempotencyKey: closingAll.key },
      );
      setAllReport(closeAllReport(outcome, t));
      setClosingAll(null);
      setTicked([]);
      await load();
    } catch (caught) {
      setError(refusalText(caught, 'positions.closeAllFailed', t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Changes a position's protective levels.
   *
   * The patch is built by `protectivePatch`, which is the only place that knows
   * the difference between "clear this level" and "leave it alone" — a
   * distinction a text box cannot express and one that decides whether a trader
   * ends up protected when they think they are not.
   */
  const saveLevels = async (position: Position) => {
    const patch = protectivePatch(form, {
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
    });
    if (patch === null) {
      setEditing(null);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await api.patch(`/positions/${position.id}`, patch, {
        idempotencyKey: `levels:${position.id}:${JSON.stringify(patch)}`,
      });
      setEditing(null);
      await load();
    } catch (caught) {
      setError(refusalText(caught, 'positions.levelsFailed', t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {error === null ? null : <ErrorNote message={error} />}
      {allReport === null ? null : (
        <Pressable
          onPress={() => setAllReport(null)}
          accessibilityRole="button"
          accessibilityLabel={t('positions.dismissReport')}
          style={[styles.report, allReport.tone === 'partial' ? styles.reportPartial : null]}
        >
          <Text style={styles.confirmText}>{allReport.message}</Text>
          {allReport.stillOpen.map((one) => {
            const position = (positions ?? []).find((p) => p.id === one.positionId);
            return (
              <Text key={one.positionId} style={styles.detail}>
                {position === undefined
                  ? one.positionId.slice(0, 8)
                  : `${position.symbol} ${position.side} ${position.volume}`}
                {' — '}
                {one.reason}
              </Text>
            );
          })}
        </Pressable>
      )}
      {closeMenu && closingAll === null ? (
        <View style={styles.confirm}>
          <Text style={styles.confirmText}>{t('positions.closeWhich')}</Text>
          <Button
            label={t('positions.closeAllConfirm', { n: (positions ?? []).length })}
            variant="danger"
            onPress={() => askClose('all')}
          />
          <Button
            label={t('positions.closeProfitable', {
              n: pickBook(positions ?? [], 'profit').length,
            })}
            variant="secondary"
            disabled={pickBook(positions ?? [], 'profit').length === 0}
            onPress={() => askClose('profit')}
          />
          <Button
            label={t('positions.closeLosing', { n: pickBook(positions ?? [], 'loss').length })}
            variant="secondary"
            disabled={pickBook(positions ?? [], 'loss').length === 0}
            onPress={() => askClose('loss')}
          />
          <Button
            label={t('common.cancel')}
            variant="outline"
            onPress={() => setCloseMenu(false)}
          />
        </View>
      ) : null}
      {(positions ?? []).length < 2 ? null : closingAll === null ? (
        <View style={styles.bookBar}>
          <Text style={styles.detail}>
            {selected.length === 0
              ? t('positions.open', { n: (positions ?? []).length })
              : t('positions.selected', { n: selected.length, total: (positions ?? []).length })}
          </Text>
          {selected.length === 0 && bookPnl !== null ? (
            <>
              <View style={{ flex: 1 }} />
              <PnlText value={bookPnl} style={styles.bookPnl} />
            </>
          ) : null}
          {selected.length === 0 ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear the selection"
              style={[styles.closeAffordance, { flex: 0, marginTop: 0 }]}
              onPress={() => setTicked([])}
            >
              <Text style={styles.closeLabel}>{t('positions.clear')}</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <View style={styles.confirm}>
          <Text style={styles.confirmText}>
            {closingAll.kind === 'profit' || closingAll.kind === 'loss'
              ? `${t(
                  closingAll.kind === 'profit'
                    ? 'positions.questionProfit'
                    : 'positions.questionLoss',
                  { n: closingAll.count },
                )} ${t('closeAll.detail')}`
              : closeAllQuestion(closingAll.count, closingAll.positionIds !== null, t)}
          </Text>
          <Button
            label={
              closingAll.positionIds === null
                ? t('positions.closeAllConfirm', { n: closingAll.count })
                : t('positions.closeSelectedConfirm', { n: closingAll.count })
            }
            variant="danger"
            busy={busy}
            onPress={() => void closeAll()}
          />
          <Button
            label={t('positions.keepThemOpen')}
            variant="quiet"
            onPress={() => setClosingAll(null)}
          />
        </View>
      )}
      {(positions ?? []).length < 2 ? null : (
        <View style={styles.tools}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('positions.sortLabel', { s: t(`positions.sort.${sort}`) })}
            onPress={() => setSort(nextSort(sort))}
            style={({ pressed }) => [styles.tool, pressed ? { opacity: 0.7 } : null]}
          >
            <Text style={styles.toolText}>
              {t('positions.sortLabel', { s: t(`positions.sort.${sort}`) })}
            </Text>
          </Pressable>
          {symbols.length < 2
            ? null
            : [null, ...symbols].map((symbol) => {
                const on = shownSymbol === symbol;
                return (
                  <Pressable
                    key={symbol ?? 'all'}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => setSymbolFilter(symbol)}
                    style={[styles.tool, on ? styles.toolOn : null]}
                  >
                    <Text style={[styles.toolText, on ? styles.toolTextOn : null]}>
                      {symbol ?? t('positions.filterAll')}
                    </Text>
                  </Pressable>
                );
              })}
        </View>
      )}
      <FlatList
        data={view}
        contentContainerStyle={{ paddingBottom: 72 }}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        ListEmptyComponent={
          positions === null ? (
            <Empty message={t('common.loading')} />
          ) : (
            <Empty
              art="positions"
              message={t('positions.none')}
              hint={t('positions.noneHint')}
              action={{ label: t('empty.toQuotes'), onPress: () => router.push('/(tabs)/market') }}
            />
          )
        }
        ListHeaderComponent={
          (positions ?? []).length === 0 ? null : (
            <View style={styles.columns}>
              <Text style={styles.columnText}>{t('positions.colInstrument')}</Text>
              <Text style={styles.columnText}>{t('positions.colPnl')}</Text>
            </View>
          )
        }
        renderItem={({ item, index }) => (
          <View
            style={[
              styles.row,
              index === 0 ? styles.rowFirst : null,
              index === view.length - 1 ? styles.rowLast : null,
              open === item.id ? styles.rowOpen : null,
            ]}
          >
            {/* TradeLocker's position row: the instrument, its side and size,
                where it opened and where it is now on the left; the result
                large on the right, with the move in points under it, and a
                cross to close it. A tap opens what else can be done. */}
            <View style={styles.rowMain}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open === item.id }}
                accessibilityLabel={`${item.symbol} ${item.side} ${item.volume}`}
                onPress={() => setOpen(open === item.id ? null : item.id)}
                style={({ pressed }) => [styles.rowBody, pressed ? { opacity: 0.75 } : null]}
              >
                <InstrumentBadge code={item.symbol} size={24} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.rowTop}>
                    <Text style={styles.symbol} numberOfLines={1}>
                      {item.symbol}
                    </Text>
                    <SideTag
                      side={item.side}
                      label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                    />
                    <Text style={styles.held}>
                      {heldFor(item.openedAt, new Date(now).toISOString())}
                    </Text>
                  </View>
                  <Text style={styles.detail} numberOfLines={1}>
                    {showPrice(item.entryPrice, precisions[item.symbol])}
                    <Text style={styles.arrow}> → </Text>
                    <Text style={{ color: tone(item.floatingPnl) }}>
                      {item.currentPrice === null
                        ? '—'
                        : showPrice(item.currentPrice, precisions[item.symbol])}
                    </Text>
                    {/* Levels only when set: a dash per missing level was noise. */}
                    {item.stopLoss === null ? null : (
                      <Text style={styles.levelSlText}>
                        {'  SL '}
                        {showPrice(item.stopLoss, precisions[item.symbol])}
                      </Text>
                    )}
                    {item.takeProfit === null ? null : (
                      <Text style={styles.levelTpText}>
                        {'  TP '}
                        {showPrice(item.takeProfit, precisions[item.symbol])}
                      </Text>
                    )}
                  </Text>
                </View>
                <View style={styles.result}>
                  {/* An em-dash, not a zero: a missing price is not a flat. */}
                  <PnlText value={item.floatingPnl} style={styles.pnl} />
                  <Text style={[styles.points, { color: tone(item.floatingPnl) }]}>
                    {movePoints(item, precisions[item.symbol]) ?? ''}
                  </Text>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Close ${item.symbol} position`}
                hitSlop={8}
                onPress={() => setClosing(closing === item.id ? null : item.id)}
                style={({ pressed }) => [styles.cross, pressed ? { opacity: 0.6 } : null]}
              >
                <Text style={styles.crossGlyph}>×</Text>
              </Pressable>
            </View>
            {item.stale === true ? (
              <Text style={styles.staleNote}>{t('positions.stale')}</Text>
            ) : null}
            {/* The chips already show the levels; the sentence adds the trail. */}
            {open === item.id &&
            item.trailingStopDistance !== null &&
            protectionLine(item, t) !== null ? (
              <Text style={styles.protection}>{protectionLine(item, t)}</Text>
            ) : null}

            {closing === item.id ? (
              <View style={styles.confirm}>
                <Text style={styles.confirmText}>
                  {t('positions.closeQuestion', {
                    volume: item.volume,
                    symbol: item.symbol,
                    pnl:
                      item.netFloatingPnl === null
                        ? t('positions.unknownAmount')
                        : formatSigned(groupDigits(item.netFloatingPnl)),
                  })}
                </Text>
                <Button
                  label={t('positions.closePosition')}
                  variant="danger"
                  busy={busy}
                  onPress={() => void close(item)}
                />
                <Button
                  label={t('positions.keepItOpen')}
                  variant="quiet"
                  onPress={() => setClosing(null)}
                />
              </View>
            ) : partial !== null && partial.id === item.id ? (
              <View style={styles.confirm}>
                <Input
                  label={t('positions.partialVolume', { v: item.volume })}
                  value={partial.volume}
                  onChange={(volume) => setPartial({ id: item.id, volume })}
                  keyboard="decimal-pad"
                  hint={
                    partialProblem(partial.volume, item.volume) === 'tooMuch'
                      ? t('positions.partialTooMuch', { v: item.volume })
                      : undefined
                  }
                  hintTone="loss"
                />
                <Button
                  label={t('positions.partialConfirm', {
                    v: partial.volume.trim() === '' ? '…' : partial.volume.trim(),
                  })}
                  variant="danger"
                  busy={busy}
                  disabled={partialProblem(partial.volume, item.volume) !== null}
                  onPress={() => void closePart(item, partial.volume.trim())}
                />
                <Button
                  label={t('common.cancel')}
                  variant="quiet"
                  onPress={() => setPartial(null)}
                />
              </View>
            ) : editing === item.id ? (
              <View style={styles.confirm}>
                <LevelField
                  label={t('positions.stopLoss')}
                  value={form.stopLoss}
                  onChange={(value) => setForm((current) => ({ ...current, stopLoss: value }))}
                />
                <LevelField
                  label={t('positions.takeProfit')}
                  value={form.takeProfit}
                  onChange={(value) => setForm((current) => ({ ...current, takeProfit: value }))}
                />
                {/* Says what will happen, in words. "Are you sure?" confirms
                    nothing, and removing a stop deserves a sentence that names
                    the consequence. */}
                <Text style={styles.confirmText}>
                  {describeChange(form, item, t) ?? t('positions.nothingChanged')}
                </Text>
                <Button
                  label={t('positions.saveLevels')}
                  busy={busy}
                  disabled={describeChange(form, item, t) === null}
                  onPress={() => void saveLevels(item)}
                />
                <Button
                  label={t('common.cancel')}
                  variant="quiet"
                  onPress={() => setEditing(null)}
                />
              </View>
            ) : open !== item.id ? null : (
              <View style={styles.actions}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/(tabs)/chart?symbol=${item.symbol}`)}
                  style={styles.closeAffordance}
                >
                  <Text style={styles.closeLabel}>{t('quotes.chart')}</Text>
                </Pressable>
                {(positions ?? []).length < 2 ? null : (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected.includes(item.id) }}
                    accessibilityLabel={`Select ${item.symbol} ${item.side} ${item.volume}`}
                    onPress={() => setTicked((current) => toggleSelected(current, item.id))}
                    style={styles.closeAffordance}
                  >
                    <Text style={styles.closeLabel}>
                      {selected.includes(item.id)
                        ? `☑ ${t('positions.selectedMark')}`
                        : `☐ ${t('positions.select')}`}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Change stop loss and take profit for ${item.symbol}`}
                  onPress={() => {
                    setForm({
                      stopLoss: item.stopLoss ?? '',
                      takeProfit: item.takeProfit ?? '',
                    });
                    setEditing(item.id);
                  }}
                  style={styles.closeAffordance}
                >
                  <Text style={styles.closeLabel}>{t('positions.levels')}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Close part of ${item.symbol} position`}
                  onPress={() => setPartial({ id: item.id, volume: '' })}
                  style={styles.closeAffordance}
                >
                  <Text style={styles.closeLabel}>{t('positions.partial')}</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}
      />
      {(positions ?? []).length < 2 || closingAll !== null || closeMenu ? null : (
        <Pressable
          accessibilityRole="button"
          style={styles.closeAllFloat}
          onPress={() => {
            setAllReport(null);
            if (selected.length === 0) {
              // All, the profitable or the losing: chosen first, then asked.
              setCloseMenu(true);
              return;
            }
            setClosingAll({
              key: closeAllKey(
                account?.id ?? 'none',
                Date.now(),
                Math.random().toString(36).slice(2),
              ),
              count: selected.length,
              positionIds: selected,
              kind: 'selected',
            });
          }}
        >
          <Text style={styles.closeAllLabel}>
            {selected.length === 0
              ? t('positions.closeAllCount', { n: (positions ?? []).length })
              : t('positions.closeCount', { n: selected.length })}
          </Text>
        </Pressable>
      )}
    </Screen>
  );
}

/** The sentence shown before saving, or null when nothing changed. */
function describeChange(
  form: { stopLoss: string; takeProfit: string },
  position: Position,
  t: Translate,
): string | null {
  const patch = protectivePatch(form, {
    stopLoss: position.stopLoss,
    takeProfit: position.takeProfit,
  });
  return patch === null ? null : t('positions.willDo', { change: describePatch(patch, t) });
}

function LevelField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}): React.ReactElement {
  const t = useT();
  return (
    <View style={styles.levelField}>
      <Text style={styles.levelLabel}>{label}</Text>
      <TextInput
        style={styles.levelInput}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        accessibilityLabel={label}
        placeholder={t('common.emptyToRemove')}
        placeholderTextColor={theme.colors.textMuted}
      />
    </View>
  );
}

/**
 * Why a partial close cannot be sent yet: nothing typed, not a number, or not
 * less than the position (closing all of it is the × beside it). The lot grid
 * is the server's to check.
 */
function partialProblem(typed: string, volume: string): 'empty' | 'bad' | 'tooMuch' | null {
  const value = typed.trim();
  if (value === '') return 'empty';
  if (!/^\d+(\.\d+)?$/.test(value) || toDecimal(value).lessThanOrEqualTo(0)) return 'bad';
  return toDecimal(value).greaterThanOrEqualTo(toDecimal(volume)) ? 'tooMuch' : null;
}

/** Blue in profit, red in loss, muted with no price: the row's one colour. */
function tone(pnl: string | null): string {
  if (pnl === null) return theme.colors.textMuted;
  return pnl.startsWith('-') ? theme.colors.negative : theme.colors.profit;
}

/** How far the price has moved in the position's favour, in points: "+127 pts". */
function movePoints(position: Position, precision: number | undefined): string | null {
  if (position.currentPrice === null) return null;
  const moved =
    position.side === 'BUY'
      ? pointsBetween(position.entryPrice, position.currentPrice, precision)
      : pointsBetween(position.currentPrice, position.entryPrice, precision);
  return moved === null ? null : `${moved} pts`;
}

const styles = themedStyles(() => ({
  row: {
    ...listRow(),
    paddingLeft: theme.spacing(1.25),
    paddingRight: theme.spacing(0.5),
    paddingVertical: theme.spacing(1),
  },

  rowFirst: listRowFirst(),
  rowLast: listRowLast(),
  rowOpen: { backgroundColor: theme.colors.surfaceRaised },
  rowMain: { flexDirection: 'row', alignItems: 'center' },
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  result: { alignItems: 'flex-end', gap: 1 },
  points: { fontFamily: theme.font.mono, fontSize: theme.type.caption },
  arrow: { color: theme.colors.textFaint },
  cross: {
    width: theme.control.xs,
    height: theme.control.xs,
    borderRadius: theme.radius.pill,
    marginLeft: theme.spacing(0.75),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceSunken,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },

  crossGlyph: {
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    lineHeight: 17,
  },

  columns: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing(1.5),
    paddingRight: theme.spacing(6),
    paddingBottom: theme.spacing(0.75),
  },
  columnText: {
    ...boxTitle(),
    fontSize: theme.type.label,
    color: theme.colors.textFaint,
  },

  rowTop: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  bookPnl: { fontFamily: theme.font.monoBold, fontSize: theme.type.small },
  held: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
  },
  pnlPill: { borderRadius: theme.radius.xs, paddingHorizontal: 8, paddingVertical: 2 },
  chevron: {
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.title,
    width: 16,
    textAlign: 'center',
  },
  volume: { fontFamily: theme.font.monoBold, color: theme.colors.text, fontSize: theme.type.small },
  lotsWord: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
  },
  levelChip: {
    fontFamily: theme.font.bold,
    fontSize: theme.type.caption,
    borderRadius: theme.radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  levelOff: { color: theme.colors.textFaint, backgroundColor: theme.colors.surfaceRaised },
  levelSl: { color: theme.colors.negative, backgroundColor: theme.colors.sellTint },
  levelTp: { color: theme.colors.profit, backgroundColor: theme.colors.profitTint },
  levelSlText: { color: theme.colors.negative },
  levelTpText: { color: theme.colors.profit },
  levelLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(0.75),
    marginTop: theme.spacing(0.75),
  },
  rowBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: theme.spacing(1),
  },
  symbol: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.small },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  side: { fontFamily: theme.font.mono, fontSize: theme.type.body },
  detail: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: 3,
  },

  pnl: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  protection: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },
  confirm: {
    marginTop: theme.spacing(1),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: theme.colors.border,
    paddingTop: theme.spacing(1),
  },
  confirmText: {
    fontFamily: theme.font.regular,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  tools: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(0.75),
    paddingHorizontal: theme.spacing(0.5),
    paddingBottom: theme.spacing(1),
  },
  tool: {
    ...sunken(),
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing(1.25),
    minHeight: theme.control.xs,
    justifyContent: 'center',
  },
  toolOn: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentTint },
  toolText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  toolTextOn: { color: theme.colors.accent },
  bookBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1),
  },
  report: {
    gap: theme.spacing(0.5),
    padding: theme.spacing(2),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  reportPartial: { backgroundColor: theme.colors.surface },
  closeAffordance: {
    ...raised(),
    flex: 1,
    marginTop: theme.spacing(1.25),
    paddingHorizontal: theme.spacing(1),
    minHeight: theme.control.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeDanger: { backgroundColor: theme.colors.sellTint, borderColor: theme.colors.negative },

  closeAllFloat: {
    position: 'absolute',
    bottom: theme.spacing(2),
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing(2),
    minHeight: theme.control.md,
    elevation: 6,
  },
  closeAllLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  closeLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.small,
  },
  actions: { flexDirection: 'row', gap: theme.spacing(1) },
  staleNote: {
    fontFamily: theme.font.regular,
    color: theme.colors.warning,
    fontSize: theme.type.caption,
    marginTop: theme.spacing(0.5),
  },
  levelField: { marginBottom: theme.spacing(1) },
  levelLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  levelInput: {
    fontFamily: theme.font.mono,
    backgroundColor: theme.colors.surfaceRaised,
    borderRadius: theme.radius.sm,
    color: theme.colors.text,
    fontSize: theme.type.body,
    minHeight: theme.control.md,
    paddingHorizontal: theme.spacing(1),
  },
}));
