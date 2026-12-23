import { shortMoment } from '../../lib/format';
import { useAccounts } from '../../lib/accounts';
import { useLiveBook } from '../../lib/live';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { Icon } from '../../components/icons';
import { listRow } from '../../lib/surfaces';
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useSession } from '../../lib/session';
import {
  Button,
  Empty,
  ErrorNote,
  Input,
  InstrumentBadge,
  Screen,
  SideTag,
  SkeletonRows,
} from '../../components/ui';
import { pendingOrderPatch } from '../../lib/protective-levels';
import { restingPriceLine } from '../../lib/pending-order-line';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { theme, themedStyles } from '../../lib/theme';
import { useT } from '../../lib/i18n';
import { outcomeText, trading } from '../../lib/askings';
import type { MessageKey } from '../../lib/messages';

interface PendingOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  volume: string;
  /** The resting price; for a stop-limit, its limit. */
  price: string;
  /** A stop-limit's stop; absent from an older API. */
  stopPrice?: string | null;
  activatedAt?: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  timeInForce: string;
  expiresAt: string | null;
  status: string;
}

/**
 * Resting orders.
 *
 * A pending order is a promise the platform keeps while nobody is watching, and
 * the only thing a trader can do about one from a phone is see it and cancel
 * it. Cancelling is behind a confirmation because it is irreversible in the way
 * that matters: the price it was waiting for may not come back.
 */
export default function Orders(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  // One account for the whole app, chosen by the trader rather than by the
  // order the server happened to list them in. See lib/accounts.tsx.
  const { selected: account } = useAccounts();
  // Moves when an order fills, is cancelled or is refused, and on reconnect.
  const { versions } = useLiveBook();
  const dockSpace = useDockSpace();
  const [orders, setOrders] = useState<PendingOrder[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ price: '', volume: '', stopLoss: '', takeProfit: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      if (account === null) {
        setOrders([]);
        return;
      }
      setOrders(
        await api.get<PendingOrder[]>('/orders/pending', { query: { accountId: account.id } }),
      );
      setError(null);
    } catch {
      setError(t('orders.loadFailed'));
    }
  }, [api, account, t]);

  useEffect(() => {
    void load();
  }, [load, versions.orders]);

  const cancel = async (order: PendingOrder) => {
    setBusy(true);
    setError(null);
    try {
      await trading.ask(['cancel', order.orderId], (key) =>
        api.delete(`/orders/${order.orderId}`, { idempotencyKey: key }),
      );
      setCancelling(null);
      await load();
    } catch (caught) {
      setError(outcomeText(caught, 'orders.cancelFailed', t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Moves a resting order.
   *
   * The patch is built by `pendingOrderPatch`, which holds the two different
   * rules this form needs: an empty price means "leave it alone" because an
   * order without a price is not an order, while an empty stop loss means
   * "remove it".
   */
  const save = async (order: PendingOrder) => {
    const patch = pendingOrderPatch(form, {
      price: order.price,
      volume: order.volume,
      stopLoss: order.stopLoss,
      takeProfit: order.takeProfit,
    });
    if (patch === null) {
      setEditing(null);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await trading.ask(['modify', order.orderId, patch], (key) =>
        api.patch(`/orders/${order.orderId}`, patch, { idempotencyKey: key }),
      );
      setEditing(null);
      await load();
    } catch (caught) {
      setError(outcomeText(caught, 'orders.changeFailed', t));
    } finally {
      setBusy(false);
    }
  };

  const list = orders ?? [];
  const cancellingOne = list.find((order) => order.orderId === cancelling);
  const editingOne = list.find((order) => order.orderId === editing);
  const leaveSheet = () => {
    if (busy) return;
    setCancelling(null);
    setEditing(null);
    setError(null);
  };
  const sheetOpen = cancellingOne !== undefined || editingOne !== undefined;

  return (
    <Screen flush>
      {error === null || sheetOpen ? null : (
        <View style={{ paddingHorizontal: theme.spacing(2) }}>
          <ErrorNote message={error} />
        </View>
      )}
      <FlatList
        data={list}
        keyExtractor={(item) => item.orderId}
        contentContainerStyle={{ paddingBottom: dockSpace }}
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
          orders === null ? (
            <SkeletonRows rows={4} label={t('common.loading')} />
          ) : (
            <Empty art="orders" message={t('orders.none')} hint={t('orders.noneHint')} />
          )
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            <InstrumentBadge code={item.symbol} size={38} />
            {/* The row is its own edit button: a resting order is mostly moved. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Change ${item.symbol} ${item.type} order`}
              onPress={() => {
                setError(null);
                setForm({
                  price: item.price,
                  volume: item.volume,
                  stopLoss: item.stopLoss ?? '',
                  takeProfit: item.takeProfit ?? '',
                });
                setEditing(item.orderId);
              }}
              style={({ pressed }) => [styles.body, pressed ? { opacity: 0.7 } : null]}
            >
              <View style={styles.top}>
                <Text style={styles.symbol}>{item.symbol}</Text>
                <SideTag
                  side={item.side}
                  label={`${t(item.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${item.volume}`}
                />
                <Text style={styles.kind}>{t(`orders.kind.${item.type}` as MessageKey)}</Text>
              </View>
              <Text style={[styles.detail, { writingDirection: NUMERIC_DIRECTION }]}>
                {restingPriceLine(item, t)} ·{' '}
                {item.timeInForce === 'GTC' || item.timeInForce === 'DAY'
                  ? t(`tif.${item.timeInForce}`)
                  : item.timeInForce}
                {item.expiresAt === null
                  ? ''
                  : ` · ${t('orders.expires', { when: shortMoment(item.expiresAt) })}`}
              </Text>
              {item.stopLoss === null && item.takeProfit === null ? null : (
                <Text style={styles.detail}>
                  {item.stopLoss === null
                    ? t('levels.noSl')
                    : t('levels.sl', { price: item.stopLoss })}{' '}
                  ·{' '}
                  {item.takeProfit === null
                    ? t('levels.noTp')
                    : t('levels.tp', { price: item.takeProfit })}
                </Text>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Cancel ${item.symbol} ${item.type} order`}
              hitSlop={10}
              onPress={() => {
                setError(null);
                setCancelling(item.orderId);
              }}
              style={({ pressed }) => [styles.cross, pressed ? { opacity: 0.6 } : null]}
            >
              <Icon name="close" color={theme.colors.textMuted} size={16} />
            </Pressable>
          </View>
        )}
      />
      <BottomSheet visible={sheetOpen} onClose={leaveSheet}>
        <View style={styles.sheet}>
          {error === null ? null : <ErrorNote message={error} />}
          {cancellingOne !== undefined ? (
            <>
              <Text style={styles.sheetTitle}>{t('orders.cancelOrder')}</Text>
              <Text style={styles.sheetText}>
                {t('orders.cancelQuestion', {
                  kind: t(`orders.kind.${cancellingOne.type}` as MessageKey),
                  line: restingPriceLine(cancellingOne, t),
                })}
              </Text>
              <Button
                label={t('orders.cancelOrder')}
                variant="danger"
                busy={busy}
                onPress={() => void cancel(cancellingOne)}
              />
              <Button
                label={t('orders.leaveIt')}
                variant="quiet"
                disabled={busy}
                onPress={leaveSheet}
              />
            </>
          ) : editingOne !== undefined ? (
            <>
              <View style={styles.sheetHead}>
                <InstrumentBadge code={editingOne.symbol} size={40} />
                <Text style={styles.sheetTitle}>{editingOne.symbol}</Text>
                <SideTag
                  side={editingOne.side}
                  label={`${t(editingOne.side === 'BUY' ? 'common.BUY' : 'common.SELL')} ${editingOne.volume}`}
                />
              </View>
              <View style={styles.pair}>
                <Input
                  style={{ flex: 1 }}
                  label={
                    editingOne.type === 'STOP_LIMIT' ? t('orders.limitPrice') : t('orders.price')
                  }
                  value={form.price}
                  onChange={(value) => setForm((c) => ({ ...c, price: value }))}
                  keyboard="decimal-pad"
                />
                <Input
                  style={{ flex: 1 }}
                  label={t('orders.volume')}
                  value={form.volume}
                  onChange={(value) => setForm((c) => ({ ...c, volume: value }))}
                  keyboard="decimal-pad"
                />
              </View>
              <View style={styles.pair}>
                <Input
                  style={{ flex: 1 }}
                  label={t('positions.stopLoss')}
                  value={form.stopLoss}
                  placeholder={t('common.emptyToRemove')}
                  onChange={(value) => setForm((c) => ({ ...c, stopLoss: value }))}
                  keyboard="decimal-pad"
                />
                <Input
                  style={{ flex: 1 }}
                  label={t('positions.takeProfit')}
                  value={form.takeProfit}
                  placeholder={t('common.emptyToRemove')}
                  onChange={(value) => setForm((c) => ({ ...c, takeProfit: value }))}
                  keyboard="decimal-pad"
                />
              </View>
              <Button
                label={t('orders.save')}
                busy={busy}
                disabled={
                  pendingOrderPatch(form, {
                    price: editingOne.price,
                    volume: editingOne.volume,
                    stopLoss: editingOne.stopLoss,
                    takeProfit: editingOne.takeProfit,
                  }) === null
                }
                onPress={() => void save(editingOne)}
              />
            </>
          ) : null}
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = themedStyles(() => ({
  row: {
    ...listRow(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.5),
  },
  body: { flex: 1, minWidth: 0 },
  top: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(0.75) },
  symbol: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.2,
  },
  kind: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  detail: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
    marginTop: 3,
  },
  cross: {
    width: theme.control.xs,
    height: theme.control.xs,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceRaised,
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
  pair: { flexDirection: 'row', gap: theme.spacing(1.25) },
}));
