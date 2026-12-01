import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import {
  RESOLUTIONS,
  RESOLUTION_LABEL,
  barWindow,
  createPlatformDatafeed,
  type ChartBar,
  type Resolution,
} from '@tp/chart-core';
import { useSession } from '../lib/session';
import { useT } from '../lib/i18n';
import { chartHtml } from '../lib/chart-html';
import { levelsFor, type LevelSource } from '../lib/chart-levels';
import { useAccounts } from '../lib/accounts';
import { useLiveBook, useLiveCandles } from '../lib/live';
import { liveBarFor } from '../lib/live-candle';
import { applyPnl, type MarkedRow } from '../lib/live-book';

type BookRow = LevelSource & MarkedRow;
import { theme, themedStyles } from '../lib/theme';
import { ChartFrame } from './chart-frame';
import { Button, ErrorNote } from './ui';
import { dragPatch, type DraggedLevel } from '../lib/chart-drag';
import { refusalText } from '../lib/messages';

interface Instrument {
  code: string;
  pricePrecision: number;
  tickSize: string;
}

/** How many bars to fetch. Enough to fill a phone screen and pan a little. */
const BARS = 200;

/**
 * One instrument's candles, with the timeframes this deployment serves.
 *
 * Renders `lightweight-charts` in a WebView, fed through `@tp/chart-core` — the
 * same datafeed boundary the web terminal reads through, and the same renderer.
 * A second candlestick implementation for the phone would be two things to keep
 * looking alike, and a trader who saw a different chart on each device would be
 * right to distrust both.
 */
export function ChartView({
  symbol,
  quote = null,
}: {
  symbol: string;
  /** The live bid and ask, drawn as labelled lines on the price scale. */
  quote?: { bid: string; ask: string } | null;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [resolution, setResolution] = useState<Resolution>('15');
  const [instrument, setInstrument] = useState<Instrument | null>(null);
  const [bars, setBars] = useState<readonly ChartBar[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const datafeed = useMemo(() => createPlatformDatafeed(api), [api]);

  /**
   * The selected account's open positions, for their lines on this chart —
   * the same list the Positions tab reads, refetched when a frame says it
   * changed, with each row's P&L following the server's newest mark.
   */
  const { selected: account } = useAccounts();
  const live = useLiveBook();
  const [book, setBook] = useState<readonly BookRow[] | null>(null);
  /** Bumped after a level is saved, so the lines are the server's at once. */
  const [refetch, setRefetch] = useState(0);
  /** A line the trader dropped, waiting for their yes. */
  const [dropped, setDropped] = useState<DraggedLevel | null>(null);
  const [clearPreview, setClearPreview] = useState(0);
  const [saving, setSaving] = useState(false);
  const [levelError, setLevelError] = useState<string | null>(null);
  /** A position whose label's cross was pressed, waiting for the trader's yes. */
  const [closingId, setClosingId] = useState<string | null>(null);

  const closePosition = async (send: boolean) => {
    const id = closingId;
    if (id === null) return;
    if (!send) {
      setClosingId(null);
      return;
    }
    setSaving(true);
    setLevelError(null);
    try {
      // The same request the Trade tab sends, and the same key: a retry of
      // this press is the same close.
      await api.post(`/positions/${id}/close`, {}, { idempotencyKey: `close:${id}` });
      setRefetch((n) => n + 1);
    } catch (caught) {
      setLevelError(refusalText(caught, 'positions.closeFailed', t));
    } finally {
      setSaving(false);
      setClosingId(null);
    }
  };

  const answer = async (send: boolean) => {
    const level = dropped;
    if (level === null) return;
    if (!send) {
      setDropped(null);
      setClearPreview((n) => n + 1);
      return;
    }
    setSaving(true);
    setLevelError(null);
    try {
      const patch = dragPatch(level);
      await api.patch(`/positions/${level.positionId}`, patch, {
        idempotencyKey: `levels:${level.positionId}:${JSON.stringify(patch)}`,
      });
      setRefetch((n) => n + 1);
    } catch (caught) {
      // The confirmed line is where it always was; the reason is the server's.
      setLevelError(refusalText(caught, 'positions.levelsFailed', t));
    } finally {
      setSaving(false);
      setDropped(null);
      setClearPreview((n) => n + 1);
    }
  };
  useEffect(() => {
    if (account === null) {
      setBook([]);
      return;
    }
    let cancelled = false;
    void api
      .get<BookRow[]>('/positions', { query: { accountId: account.id } })
      .then((rows) => {
        if (!cancelled) setBook(rows);
      })
      // No lines is the honest picture of a book that could not be read; the
      // Positions tab says why.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, account, live.versions.positions, refetch]);
  const marked = applyPnl(book, account === null ? undefined : live.pnl[account.id]);
  const levels = useMemo(
    () => levelsFor(marked ?? [], symbol, instrument?.pricePrecision, account?.currency),
    [marked, symbol, instrument],
  );
  /**
   * The row of timeframes is what this deployment serves, asked once. Until it
   * answers, the platform's vocabulary — a chip that may then disappear is
   * preferred to a row that appears late.
   */
  const [served, setServed] = useState<readonly Resolution[]>(RESOLUTIONS);
  useEffect(() => {
    let cancelled = false;
    void datafeed
      .resolutions()
      .then((list) => {
        if (!cancelled && list.length > 0) setServed(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [datafeed]);

  useEffect(() => {
    setInstrument(null);
    setReady(false);
    void (async () => {
      try {
        setInstrument(await api.get<Instrument>(`/symbols/${symbol}`));
      } catch {
        setError(t('chart.instrumentFailed'));
      }
    })();
  }, [api, symbol, t]);

  const load = useCallback(async () => {
    try {
      // Snapped to the bar boundary by `barWindow`, so it changes once per bar
      // instead of once per render — which stops this becoming a poll.
      const { fromMs, toMs } = barWindow(resolution, BARS, Date.now());
      setBars(await datafeed.history(symbol, resolution, fromMs, toMs));
      setError(null);
    } catch {
      setError(t('chart.barsFailed'));
    }
  }, [datafeed, symbol, resolution, t]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * The candle being built, live: the server sends it on every tick for the
   * instrument and timeframe on screen, so the last bar moves as the price
   * does instead of waiting for the next history load.
   */
  const candles = useLiveCandles();
  const [liveBar, setLiveBar] = useState<ChartBar | null>(null);
  useEffect(() => {
    setLiveBar(null);
    const watch = { symbol, resolution };
    return candles.follow(watch, (data) => {
      const bar = liveBarFor(data, watch);
      if (bar !== null) setLiveBar(bar);
    });
  }, [candles, symbol, resolution]);

  // Back from a dropped connection: the bars missed meanwhile come from the
  // history, then the live bar carries on from there.
  const lastStatus = useRef(live.status);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = live.status;
    if (live.status === 'live' && before === 'reconnecting') void load();
  }, [live.status, load]);

  const html = useMemo(
    () =>
      chartHtml({
        theme: {
          background: theme.colors.background,
          text: theme.colors.textMuted,
          grid: theme.colors.border,
          up: theme.colors.positive,
          down: theme.colors.negative,
          profit: theme.colors.profit,
          bid: theme.colors.accent,
        },
        // The instrument's own precision: drawing EURUSD to two decimals
        // flattens every move it makes.
        pricePrecision: instrument?.pricePrecision ?? 2,
        minMove: instrument?.tickSize ?? '0.01',
      }),
    [instrument],
  );

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.resolutions}
        style={{ flexGrow: 0 }}
      >
        {served.map((value) => (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityState={{ selected: value === resolution }}
            accessibilityLabel={`${RESOLUTION_LABEL[value]}`}
            onPress={() => setResolution(value)}
            style={[styles.chip, value === resolution ? styles.chipActive : null]}
          >
            <Text style={[styles.chipLabel, value === resolution ? styles.chipLabelActive : null]}>
              {RESOLUTION_LABEL[value]}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      {error === null ? null : <ErrorNote message={error} />}
      <View style={styles.chart}>
        <ChartFrame
          key={symbol}
          html={html}
          bars={bars}
          levels={levels}
          ready={ready}
          onReady={() => setReady(true)}
          onError={() => setError(t('chart.offline'))}
          onLevel={(level) => {
            setLevelError(null);
            setDropped(level);
          }}
          clearPreview={clearPreview}
          liveBar={liveBar}
          quote={quote}
          onClose={(positionId) => {
            setLevelError(null);
            setDropped(null);
            setClosingId(positionId);
          }}
        />
      </View>
      {levelError === null ? null : <ErrorNote message={levelError} />}
      {closingId === null ? null : (
        <View style={[styles.ask, { borderColor: theme.colors.negative }]}>
          <Text style={styles.askText}>
            {(() => {
              const row = (marked ?? []).find((position) => position.id === closingId);
              return row === undefined
                ? t('chart.closeAsk', { position: '' })
                : t('chart.closeAsk', {
                    position: `${row.symbol} ${row.side} ${row.volume}`,
                  });
            })()}
          </Text>
          <View style={styles.askButtons}>
            <View style={{ flex: 1 }}>
              <Button
                label={t('positions.close')}
                variant="danger"
                busy={saving}
                onPress={() => void closePosition(true)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label={t('common.cancel')}
                variant="quiet"
                onPress={() => void closePosition(false)}
              />
            </View>
          </View>
        </View>
      )}
      {closingId !== null ? null : dropped === null ? (
        levels.some((level) => level.drag !== undefined) ? (
          <Text style={styles.dragHint}>{t('chart.dragHint')}</Text>
        ) : null
      ) : (
        <View
          style={[
            styles.ask,
            {
              borderColor:
                dropped.kind === 'STOP_LOSS' ? theme.colors.negative : theme.colors.profit,
            },
          ]}
        >
          <Text style={styles.askText}>
            {t(dropped.kind === 'STOP_LOSS' ? 'chart.setStop' : 'chart.setTarget', {
              price: dropped.price,
            })}
          </Text>
          <View style={styles.askButtons}>
            <View style={{ flex: 1 }}>
              <Button
                label={t('chart.set')}
                variant={dropped.kind === 'STOP_LOSS' ? 'danger' : 'primary'}
                busy={saving}
                onPress={() => void answer(true)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label={t('common.cancel')}
                variant="quiet"
                onPress={() => void answer(false)}
              />
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  // One strip, as TradeLocker draws its timeframes: the active one lit
  // inside it, not seven separate buttons.
  resolutions: {
    flexGrow: 1,
    gap: 2,
    padding: 3,
    marginBottom: theme.spacing(1),
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surface,
  },
  chip: {
    flexGrow: 1,
    paddingHorizontal: theme.spacing(1),
    borderRadius: theme.radius.xs,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: theme.colors.accentTint },
  chipLabel: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  chipLabelActive: { fontFamily: theme.font.bold, color: theme.colors.accent },
  dragHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
    textAlign: 'center',
    marginTop: 8,
  },
  ask: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    padding: theme.spacing(1.25),
    marginTop: theme.spacing(1),
  },
  askText: { fontFamily: theme.font.semibold, color: theme.colors.text, fontSize: theme.type.body },
  askButtons: { flexDirection: 'row', gap: theme.spacing(1) },
  chart: { flex: 1, borderRadius: theme.radius.md, overflow: 'hidden' },
}));
