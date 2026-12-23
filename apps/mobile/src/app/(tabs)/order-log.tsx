import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, SectionList, Text, View } from 'react-native';
import { orderFacts, orderWhy } from '@tp/trading-core';
import { AccountPicker } from '../../components/account-picker';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { SheetBody } from '../../components/rows';
import {
  Empty,
  ErrorNote,
  InstrumentBadge,
  Screen,
  SideTag,
  SkeletonRows,
} from '../../components/ui';
import { useAccounts } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { clockTime, dayHeading, groupDigits, shortMoment } from '../../lib/format';
import { localDay } from '../../lib/history-view';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { MESSAGES, type MessageKey, type Translate } from '../../lib/messages';
import { showPrice, usePrecisions } from '../../lib/precisions';
import { useSession } from '../../lib/session';
import { listRow } from '../../lib/surfaces';
import { theme, themedStyles } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';

interface PastOrder {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  volume: string;
  filledVolume: string;
  positionId: string | null;
  createdAt: string;
}

/** One thing that happened to an order, with the order's own facts of that moment. */
interface OrderEvent {
  type: string;
  fromStatus: string | null;
  toStatus: string;
  payload: Record<string, unknown> | null;
  at: string;
}

const RECENT = 100;

/**
 * Every order this account placed, and what became of it: filled, cancelled,
 * expired, or refused by a venue. One the platform's own checks refused never became
 * an order, and is not here; the ticket said why at the time.
 *
 * The resting ones are managed from Trade. This is the record: pressing an order
 * reads its trail from the server, each step with its time, its facts as they were
 * written, and the reason when there was one.
 */
export default function OrderLog(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { selected: account } = useAccounts();
  const { versions } = useLiveBook();
  const dockSpace = useDockSpace();
  const [open, setOpen] = useState<PastOrder | null>(null);
  const id = account?.id ?? null;
  const read = useRead<readonly PastOrder[]>(
    useCallback(
      async () =>
        id === null
          ? []
          : api.get<PastOrder[]>('/orders', { query: { accountId: id, limit: RECENT } }),
      [api, id],
    ),
  );
  const { reload } = read;
  // An order filled or refused while this is open belongs in it.
  useEffect(() => {
    if (versions.orders > 0) void reload();
  }, [versions.orders, reload]);
  const pull = usePull(reload);

  const days = useMemo(() => {
    const groups = new Map<string, PastOrder[]>();
    for (const order of read.data ?? []) {
      const day = localDay(new Date(order.createdAt));
      const list = groups.get(day);
      if (list === undefined) groups.set(day, [order]);
      else list.push(order);
    }
    return [...groups].map(([day, data]) => ({ day, data }));
  }, [read.data]);

  return (
    <Screen flush>
      <AccountPicker />
      {read.failed === null ? null : (
        <View style={{ paddingHorizontal: theme.spacing(2) }}>
          <ErrorNote message={t('olog.loadFailed')} />
        </View>
      )}
      <SectionList
        sections={days}
        keyExtractor={(item) => item.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: dockSpace }}
        refreshControl={pull}
        ListEmptyComponent={
          read.data === null ? (
            read.failed === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : null
          ) : (
            <Empty art="orders" message={t('olog.none')} hint={t('olog.noneHint')} />
          )
        }
        renderSectionHeader={({ section }) => (
          <Text style={styles.day}>{dayHeading(section.day)}</Text>
        )}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => setOpen(item)}
            style={({ pressed }) => [styles.row, pressed ? { opacity: 0.7 } : null]}
          >
            <InstrumentBadge code={item.symbol} size={38} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.top}>
                <Text style={styles.symbol}>{item.symbol}</Text>
                <SideTag
                  side={item.side}
                  label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                />
              </View>
              <Text style={styles.detail} numberOfLines={1}>
                {kindWords(item.type, t)}, {clockTime(item.createdAt)}
              </Text>
            </View>
            <Text style={[styles.status, { color: INK[standing(item.status)]() }]}>
              {statusWords(item.status, t)}
            </Text>
          </Pressable>
        )}
      />
      <BottomSheet visible={open !== null} onClose={() => setOpen(null)}>
        {open === null ? null : <Trail key={open.id} order={open} />}
      </BottomSheet>
    </Screen>
  );
}

/** What happened to one order, first to last, down a line. */
function Trail({ order }: { order: PastOrder }): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const precision = usePrecisions()[order.symbol];
  const [events, setEvents] = useState<readonly OrderEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    api
      .get<OrderEvent[]>(`/orders/${order.id}/events`)
      .then((next) => {
        if (current) setEvents(next);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [api, order.id]);

  const partly =
    order.status === 'PARTIALLY_FILLED' ||
    (order.status !== 'FILLED' && /[1-9]/.test(order.filledVolume));
  return (
    <SheetBody
      title={`${order.symbol}, ${statusWords(order.status, t).toLowerCase()}`}
      hint={[
        `${t(order.side === 'BUY' ? 'common.buy' : 'common.sell')} ${order.volume}, ${kindWords(order.type, t).toLowerCase()}`,
        ...(partly
          ? [t('olog.filledOf', { filled: order.filledVolume, volume: order.volume })]
          : []),
      ].join('. ')}
      error={failed ? t('olog.trailFailed') : null}
    >
      {events === null ? (
        failed ? null : (
          <SkeletonRows rows={3} label={t('common.loading')} />
        )
      ) : (
        events.map((event, index) => {
          const { by, reason } = orderWhy(event.payload);
          const facts = orderFacts(event.payload).map(
            ({ fact, value }) =>
              `${t(`trail.fact.${fact}`)} ${
                PRICES.has(fact)
                  ? showPrice(value, precision)
                  : fact === 'expiresAt'
                    ? shortMoment(value)
                    : fact === 'timeInForce' && (value === 'GTC' || value === 'DAY')
                      ? t(`tif.${value}`)
                      : groupDigits(value)
              }`,
          );
          if (by !== null) facts.push(t('trail.by', { who: by }));
          return (
            <View key={index} style={styles.step}>
              <View style={styles.rail}>
                <View style={[styles.dot, { backgroundColor: INK[standing(event.toStatus)]() }]} />
                {index === events.length - 1 ? null : <View style={styles.line} />}
              </View>
              <View style={styles.stepBody}>
                <View style={styles.top}>
                  <Text style={styles.stepName}>{eventWords(event.type, t)}</Text>
                  <View style={{ flex: 1 }} />
                  <Text style={styles.detail}>{clockTime(event.at, true)}</Text>
                </View>
                {facts.length === 0 ? null : (
                  <Text style={[styles.facts, { writingDirection: NUMERIC_DIRECTION }]}>
                    {facts.join(', ')}
                  </Text>
                )}
                {reason === null ? null : (
                  <Text style={styles.reason}>{reasonWords(reason, t)}</Text>
                )}
              </View>
            </View>
          );
        })
      )}
    </SheetBody>
  );
}

const PRICES: ReadonlySet<string> = new Set([
  'price',
  'averagePrice',
  'restingPrice',
  'stopPrice',
  'stopLoss',
  'takeProfit',
  'bid',
  'ask',
  'previousPrice',
  'previousStopPrice',
  'previousStopLoss',
  'previousTakeProfit',
]);

type Standing = 'done' | 'refused' | 'going' | 'over';
function standing(status: string): Standing {
  if (status === 'FILLED' || status === 'PARTIALLY_FILLED') return 'done';
  if (status === 'REJECTED') return 'refused';
  return status === 'CANCELLED' || status === 'EXPIRED' ? 'over' : 'going';
}
const INK: Readonly<Record<Standing, () => string>> = {
  done: () => theme.colors.positive,
  refused: () => theme.colors.negative,
  going: () => theme.colors.accent,
  over: () => theme.colors.textMuted,
};

/** A code in the reader's words; one this version does not know, as it came. */
const said = (key: string, code: string, t: Translate) =>
  key in MESSAGES.en ? t(key as MessageKey) : code;
const statusWords = (status: string, t: Translate) => said(`olog.status.${status}`, status, t);
const eventWords = (type: string, t: Translate) => said(`trail.event.${type}`, type, t);
const kindWords = (type: string, t: Translate) => said(`orders.kind.${type}`, type, t);
const reasonWords = (reason: string, t: Translate) => said(`err.${reason}`, reason, t);

const styles = themedStyles(() => ({
  day: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    paddingHorizontal: theme.spacing(2),
    paddingTop: theme.spacing(2),
    paddingBottom: theme.spacing(0.5),
  },
  row: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.25),
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  symbol: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.2,
  },
  detail: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: 2,
  },
  status: { fontFamily: theme.font.semibold, fontSize: theme.type.small },
  step: { flexDirection: 'row', gap: theme.spacing(1.5) },
  rail: { width: 12, alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: theme.radius.pill, marginTop: 5 },
  line: { flex: 1, width: 2, marginVertical: 4, backgroundColor: theme.colors.border },
  stepBody: { flex: 1, minWidth: 0, paddingBottom: theme.spacing(1.75) },
  stepName: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  facts: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    lineHeight: 19,
    marginTop: 2,
  },
  reason: {
    fontFamily: theme.font.medium,
    color: theme.colors.negative,
    fontSize: theme.type.small,
    marginTop: 2,
  },
}));
