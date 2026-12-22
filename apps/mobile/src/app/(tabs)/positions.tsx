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
import { listRow } from '../../lib/surfaces';
import { levelTrack } from '../../lib/level-track';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { Icon, type IconName } from '../../components/icons';
import { useSession } from '../../lib/session';
import { useAccounts } from '../../lib/accounts';
import { useLiveBook } from '../../lib/live';
import { applyPnl } from '../../lib/live-book';
import {
  Button,
  Chip,
  Empty,
  ErrorNote,
  Input,
  InstrumentBadge,
  Screen,
  SideTag,
  SkeletonRows,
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
  const dockSpace = useDockSpace();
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

  const all = positions ?? [];
  const named = (id: string | null) => (id === null ? undefined : all.find((p) => p.id === id));
  /** What the sheet is about: one position, or a group of them. */
  const closingOne = named(closing);
  const partialOne = named(partial?.id ?? null);
  const editingOne = named(editing);
  const sheetOpen =
    closingOne !== undefined ||
    partialOne !== undefined ||
    editingOne !== undefined ||
    closingAll !== null ||
    closeMenu;
  const leaveSheet = () => {
    if (busy) return;
    setClosing(null);
    setPartial(null);
    setEditing(null);
    setClosingAll(null);
    setCloseMenu(false);
    setError(null);
  };

  return (
    <Screen flush>
      {error === null || sheetOpen ? null : (
        <View style={styles.inset}>
          <ErrorNote message={error} />
        </View>
      )}
      {allReport === null ? null : (
        <Pressable
          onPress={() => setAllReport(null)}
          accessibilityRole="button"
          accessibilityLabel={t('positions.dismissReport')}
          style={[styles.report, allReport.tone === 'partial' ? styles.reportPartial : null]}
        >
          <Text style={styles.reportText}>{allReport.message}</Text>
          {allReport.stillOpen.map((one) => {
            const position = named(one.positionId);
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
      {all.length < 2 ? null : (
        <>
          <View style={styles.bookBar}>
            <Text style={styles.bookText}>
              {selected.length === 0
                ? t('positions.open', { n: all.length })
                : t('positions.selected', { n: selected.length, total: all.length })}
            </Text>
            {selected.length === 0 && bookPnl !== null ? (
              <PnlText value={bookPnl} style={styles.bookPnl} />
            ) : null}
            <View style={{ flex: 1 }} />
            {selected.length === 0 ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear the selection"
                hitSlop={8}
                onPress={() => setTicked([])}
              >
                <Text style={styles.clear}>{t('positions.clear')}</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.closeAll, pressed ? { opacity: 0.7 } : null]}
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
                  ? t('positions.closeAllCount', { n: all.length })
                  : t('positions.closeCount', { n: selected.length })}
              </Text>
            </Pressable>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.tools}
          >
            <Chip
              icon="sort"
              label={capital(t(`positions.sort.${sort}`))}
              accessibilityLabel={t('positions.sortLabel', { s: t(`positions.sort.${sort}`) })}
              onPress={() => setSort(nextSort(sort))}
            />
            {symbols.length < 2
              ? null
              : [null, ...symbols].map((symbol) => (
                  <Chip
                    key={symbol ?? 'all'}
                    label={symbol ?? t('positions.filterAll')}
                    active={shownSymbol === symbol}
                    onPress={() => setSymbolFilter(symbol)}
                  />
                ))}
          </ScrollView>
        </>
      )}
      <FlatList
        data={view}
        contentContainerStyle={{ paddingBottom: dockSpace }}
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
            <SkeletonRows rows={4} label={t('common.loading')} />
          ) : (
            <Empty
              art="positions"
              message={t('positions.none')}
              hint={t('positions.noneHint')}
              action={{ label: t('empty.toQuotes'), onPress: () => router.push('/(tabs)/market') }}
            />
          )
        }
        renderItem={({ item }) => {
          const px = (value: string) => showPrice(value, precisions[item.symbol]);
          const track = levelTrack(item);
          const expanded = open === item.id;
          return (
            <View style={[styles.row, expanded ? styles.rowOpen : null]}>
              {/* The instrument, its side and size, where it opened and where it
                  is now on the left; the result large on the right, with the
                  move in points under it, and a cross to close it. A tap opens
                  what else can be done. */}
              <View style={styles.rowMain}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${item.symbol} ${item.side} ${item.volume}`}
                  onPress={() => setOpen(expanded ? null : item.id)}
                  style={({ pressed }) => [styles.rowBody, pressed ? { opacity: 0.7 } : null]}
                >
                  <InstrumentBadge code={item.symbol} size={38} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <View style={styles.rowTop}>
                      <Text style={styles.symbol} numberOfLines={1}>
                        {item.symbol}
                      </Text>
                      <SideTag
                        side={item.side}
                        label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                      />
                    </View>
                    <Text style={styles.detail} numberOfLines={1}>
                      {px(item.entryPrice)}
                      <Text style={styles.arrow}> → </Text>
                      <Text style={styles.now}>
                        {item.currentPrice === null ? '—' : px(item.currentPrice)}
                      </Text>
                    </Text>
                  </View>
                  <View style={styles.result}>
                    {/* An em-dash, not a zero: a missing price is not a flat. */}
                    <PnlText value={item.floatingPnl} style={styles.pnl} />
                    <Text style={styles.points}>
                      {movePoints(item, precisions[item.symbol]) ?? ''}
                      {'  '}
                      {heldFor(item.openedAt, new Date(now).toISOString())}
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Close ${item.symbol} position`}
                  hitSlop={10}
                  onPress={() => {
                    setError(null);
                    setClosing(item.id);
                  }}
                  style={({ pressed }) => [styles.cross, pressed ? { opacity: 0.6 } : null]}
                >
                  <Icon name="close" color={theme.colors.textMuted} size={16} />
                </Pressable>
              </View>
              {/* Levels only when set: a dash per missing level was noise. With
                  both, the way from one to the other and where the price is. */}
              {item.stopLoss === null && item.takeProfit === null ? null : (
                <View style={styles.levels}>
                  {item.stopLoss === null ? null : (
                    <Text style={[styles.level, { color: theme.colors.negative }]}>
                      SL {px(item.stopLoss)}
                    </Text>
                  )}
                  {track === null ? (
                    <View style={{ flex: 1 }} />
                  ) : (
                    <View style={styles.track} accessibilityElementsHidden>
                      <View
                        style={[
                          styles.trackFill,
                          {
                            left: `${Math.min(track.entry, track.now) * 100}%`,
                            width: `${Math.abs(track.now - track.entry) * 100}%`,
                            backgroundColor: tone(item.floatingPnl),
                          },
                        ]}
                      />
                      <View style={[styles.trackEntry, { left: `${track.entry * 100}%` }]} />
                      <View
                        style={[
                          styles.trackNow,
                          {
                            left: `${track.now * 100}%`,
                            backgroundColor: tone(item.floatingPnl),
                          },
                        ]}
                      />
                    </View>
                  )}
                  {item.takeProfit === null ? null : (
                    <Text style={[styles.level, { color: theme.colors.profit }]}>
                      TP {px(item.takeProfit)}
                    </Text>
                  )}
                </View>
              )}
              {item.stale === true ? (
                <Text style={styles.staleNote}>{t('positions.stale')}</Text>
              ) : null}
              {/* The track already shows the levels; the sentence adds the trail. */}
              {expanded &&
              item.trailingStopDistance !== null &&
              protectionLine(item, t) !== null ? (
                <Text style={styles.protection}>{protectionLine(item, t)}</Text>
              ) : null}
              {expanded ? (
                <View style={styles.actions}>
                  <Action
                    icon="chart"
                    label={t('quotes.chart')}
                    onPress={() => router.push(`/(tabs)/chart?symbol=${item.symbol}`)}
                  />
                  <Action
                    icon="sliders"
                    label={t('positions.levels')}
                    accessibilityLabel={`Change stop loss and take profit for ${item.symbol}`}
                    onPress={() => {
                      setError(null);
                      setForm({
                        stopLoss: item.stopLoss ?? '',
                        takeProfit: item.takeProfit ?? '',
                      });
                      setEditing(item.id);
                    }}
                  />
                  <Action
                    icon="scissors"
                    label={t('positions.partial')}
                    accessibilityLabel={`Close part of ${item.symbol} position`}
                    onPress={() => {
                      setError(null);
                      setPartial({ id: item.id, volume: '' });
                    }}
                  />
                  {all.length < 2 ? null : (
                    <Action
                      icon="check"
                      label={
                        selected.includes(item.id)
                          ? t('positions.selectedMark')
                          : t('positions.select')
                      }
                      checked={selected.includes(item.id)}
                      accessibilityLabel={`Select ${item.symbol} ${item.side} ${item.volume}`}
                      onPress={() => setTicked((current) => toggleSelected(current, item.id))}
                    />
                  )}
                </View>
              ) : null}
            </View>
          );
        }}
      />

      {/* Every question about the book is asked on one sheet, over a dimmed
          list that has not moved: closing one, part of one, or many, and
          changing its levels. */}
      <BottomSheet visible={sheetOpen} onClose={leaveSheet}>
        <View style={styles.sheet}>
          {error === null ? null : <ErrorNote message={error} />}
          {closingAll !== null ? (
            <>
              <Text style={styles.sheetTitle}>
                {closingAll.positionIds === null
                  ? t('positions.closeAllConfirm', { n: closingAll.count })
                  : t('positions.closeSelectedConfirm', { n: closingAll.count })}
              </Text>
              <Text style={styles.sheetText}>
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
                disabled={busy}
                onPress={leaveSheet}
              />
            </>
          ) : closeMenu ? (
            <>
              <Text style={styles.sheetTitle}>{t('positions.closeWhich')}</Text>
              <Button
                label={t('positions.closeAllConfirm', { n: all.length })}
                variant="danger"
                onPress={() => askClose('all')}
              />
              <Button
                label={t('positions.closeProfitable', { n: pickBook(all, 'profit').length })}
                variant="secondary"
                disabled={pickBook(all, 'profit').length === 0}
                onPress={() => askClose('profit')}
              />
              <Button
                label={t('positions.closeLosing', { n: pickBook(all, 'loss').length })}
                variant="secondary"
                disabled={pickBook(all, 'loss').length === 0}
                onPress={() => askClose('loss')}
              />
            </>
          ) : closingOne !== undefined ? (
            <>
              <SheetHead position={closingOne} />
              {/* The figure being realised, live, at the moment it is agreed to. */}
              <PnlText value={closingOne.netFloatingPnl} style={styles.sheetPnl} />
              <Text style={[styles.sheetText, { textAlign: 'center' }]}>
                {t('positions.closeQuestion', {
                  volume: closingOne.volume,
                  symbol: closingOne.symbol,
                  pnl:
                    closingOne.netFloatingPnl === null
                      ? t('positions.unknownAmount')
                      : formatSigned(groupDigits(closingOne.netFloatingPnl)),
                })}
              </Text>
              <Button
                label={t('positions.closePosition')}
                variant="danger"
                busy={busy}
                onPress={() => void close(closingOne)}
              />
              <Button
                label={t('positions.keepItOpen')}
                variant="quiet"
                disabled={busy}
                onPress={leaveSheet}
              />
            </>
          ) : partialOne !== undefined && partial !== null ? (
            <>
              <SheetHead position={partialOne} />
              <Input
                label={t('positions.partialVolume', { v: partialOne.volume })}
                value={partial.volume}
                onChange={(volume) => setPartial({ id: partialOne.id, volume })}
                keyboard="decimal-pad"
                hint={
                  partialProblem(partial.volume, partialOne.volume) === 'tooMuch'
                    ? t('positions.partialTooMuch', { v: partialOne.volume })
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
                disabled={partialProblem(partial.volume, partialOne.volume) !== null}
                onPress={() => void closePart(partialOne, partial.volume.trim())}
              />
            </>
          ) : editingOne !== undefined ? (
            <>
              <SheetHead position={editingOne} />
              <View style={styles.pair}>
                <Input
                  style={{ flex: 1 }}
                  label={t('positions.stopLoss')}
                  value={form.stopLoss}
                  onChange={(value) => setForm((current) => ({ ...current, stopLoss: value }))}
                  keyboard="decimal-pad"
                  placeholder={t('common.emptyToRemove')}
                />
                <Input
                  style={{ flex: 1 }}
                  label={t('positions.takeProfit')}
                  value={form.takeProfit}
                  onChange={(value) => setForm((current) => ({ ...current, takeProfit: value }))}
                  keyboard="decimal-pad"
                  placeholder={t('common.emptyToRemove')}
                />
              </View>
              {/* Says what will happen, in words. "Are you sure?" confirms
                  nothing, and removing a stop deserves a sentence that names
                  the consequence. */}
              <Text style={styles.sheetText}>
                {describeChange(form, editingOne, t) ?? t('positions.nothingChanged')}
              </Text>
              <Button
                label={t('positions.saveLevels')}
                busy={busy}
                disabled={describeChange(form, editingOne, t) === null}
                onPress={() => void saveLevels(editingOne)}
              />
            </>
          ) : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}

/** The sort's name starts its own chip, and a sentence elsewhere. */
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Which position a sheet is about: its mark, its side and size. */
function SheetHead({ position }: { position: Position }): React.ReactElement {
  const t = useT();
  return (
    <View style={styles.sheetHead}>
      <InstrumentBadge code={position.symbol} size={40} />
      <Text style={styles.sheetTitle}>{position.symbol}</Text>
      <SideTag
        side={position.side}
        label={`${t(position.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${position.volume}`}
      />
    </View>
  );
}

/** One of the things an opened row offers: its picture over its name. */
function Action({
  icon,
  label,
  onPress,
  accessibilityLabel,
  checked,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
  /** Makes it a checkbox, and lights it when ticked. */
  checked?: boolean;
}): React.ReactElement {
  const on = checked === true;
  return (
    <Pressable
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'}
      {...(checked === undefined ? {} : { accessibilityState: { checked } })}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        on ? { backgroundColor: theme.colors.accent } : null,
        pressed ? { opacity: 0.7, transform: [{ scale: 0.96 }] } : null,
      ]}
    >
      <Icon name={icon} color={on ? theme.colors.onAccent : theme.colors.accent} size={19} />
      <Text
        style={[styles.actionLabel, on ? { color: theme.colors.onAccent } : null]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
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
  inset: { paddingHorizontal: theme.spacing(2) },
  row: { ...listRow(), paddingRight: theme.spacing(1.5), paddingVertical: theme.spacing(1.5) },
  rowOpen: { backgroundColor: theme.colors.surfaceRaised },
  rowMain: { flexDirection: 'row', alignItems: 'center' },
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1.5) },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  symbol: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.2,
  },
  detail: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
    marginTop: 3,
  },
  arrow: { color: theme.colors.textFaint },
  now: { fontFamily: theme.font.monoBold, color: theme.colors.text },
  result: { alignItems: 'flex-end' },
  pnl: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title + 1, marginRight: -4 },
  points: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: 2,
  },
  cross: {
    width: theme.control.xs,
    height: theme.control.xs,
    borderRadius: theme.radius.pill,
    marginLeft: theme.spacing(1),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceRaised,
  },
  levels: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    marginTop: theme.spacing(1),
    paddingLeft: 50,
    paddingRight: theme.spacing(0.5),
  },
  level: { fontFamily: theme.font.monoBold, fontSize: theme.type.label },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    marginHorizontal: 4,
    backgroundColor: theme.colors.border,
  },
  trackFill: { position: 'absolute', top: 0, bottom: 0, borderRadius: 2 },
  trackEntry: {
    position: 'absolute',
    top: -2,
    width: 2,
    height: 8,
    marginLeft: -1,
    backgroundColor: theme.colors.textFaint,
  },
  trackNow: {
    position: 'absolute',
    top: -3,
    width: 10,
    height: 10,
    marginLeft: -5,
    borderRadius: theme.radius.pill,
    borderWidth: 2,
    borderColor: theme.colors.surface,
  },
  protection: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(1),
  },
  staleNote: {
    fontFamily: theme.font.medium,
    color: theme.colors.warning,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.75),
  },
  actions: { flexDirection: 'row', gap: theme.spacing(1), marginTop: theme.spacing(1.5) },
  action: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
  },
  actionLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.label,
  },
  bookBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    paddingHorizontal: theme.spacing(2),
    paddingTop: theme.spacing(1),
  },
  bookText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  bookPnl: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.body },
  clear: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  closeAll: {
    minHeight: theme.control.xs,
    paddingHorizontal: theme.spacing(1.5),
    borderRadius: theme.radius.pill,
    justifyContent: 'center',
    backgroundColor: theme.colors.sellTint,
  },
  closeAllLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.negative,
    fontSize: theme.type.small,
  },
  tools: {
    gap: theme.spacing(0.75),
    paddingHorizontal: theme.spacing(2),
    paddingTop: theme.spacing(1.25),
    paddingBottom: theme.spacing(0.75),
  },
  report: {
    gap: theme.spacing(0.5),
    marginHorizontal: theme.spacing(2),
    marginTop: theme.spacing(1),
    padding: theme.spacing(1.5),
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.buyTint,
  },
  reportPartial: { backgroundColor: theme.colors.warningTint },
  reportText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  sheet: { paddingHorizontal: theme.spacing(2) },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    marginBottom: theme.spacing(2),
  },
  sheetTitle: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading,
    letterSpacing: -0.4,
  },
  sheetText: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    lineHeight: 22,
    marginTop: theme.spacing(0.5),
    marginBottom: theme.spacing(1),
  },
  sheetPnl: {
    alignSelf: 'center',
    fontFamily: theme.font.monoHeavy,
    fontSize: theme.type.hero,
  },
  pair: { flexDirection: 'row', gap: theme.spacing(1.25) },
}));
