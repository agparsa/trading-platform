import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { AlertSheet, type PriceAlert } from '../../components/alert-sheet';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import { Row } from '../../components/rows';
import { Stage } from '../../components/stage';
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorNote,
  InstrumentBadge,
  Screen,
  SkeletonRows,
} from '../../components/ui';
import { awayFrom, nearest } from '../../lib/alert-level';
import { alertsChanged, onAlertsChanged } from '../../lib/alert-watch';
import { briefMoment } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useInstruments } from '../../lib/instruments';
import { MESSAGES, refusalText, type MessageKey } from '../../lib/messages';
import { showPrice, usePrecisions } from '../../lib/precisions';
import { useSession } from '../../lib/session';
import { theme, themedStyles } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';
import { useRealtimeQuotes } from '../../lib/use-realtime-quotes';

/** As much of the past as answers "did that one go off"; the rest is history. */
const PAST = 30;

/**
 * Levels somebody asked to be told about: the ones still waiting, how far the
 * price is from each, and what became of the rest.
 *
 * Kept apart from pending orders everywhere, though both name an instrument, a
 * direction and a price: an order trades when the price gets there, and this only
 * says so. A line read as an instruction somebody had given would be the costliest
 * misreading this screen could invite.
 */
export default function PriceAlerts(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { quotes } = useRealtimeQuotes();
  const instruments = useInstruments();
  const precisions = usePrecisions();
  const dockSpace = useDockSpace();
  /** Opened from an instrument: its sheet is what they came for. */
  const asked = useLocalSearchParams<{ symbol?: string; at?: string }>();
  const [adding, setAdding] = useState<{ symbol: string | null } | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (typeof asked.symbol === 'string' && asked.symbol !== '') {
      setNote(null);
      setAdding({ symbol: asked.symbol });
    }
  }, [asked.symbol, asked.at]);

  const read = useRead<readonly PriceAlert[]>(
    useCallback(async () => (await api.get<{ alerts: PriceAlert[] }>('/alerts')).alerts, [api]),
  );
  const pull = usePull(read.reload);
  const { reload } = read;
  // One that goes off while the list is on screen moves out of what is waited for.
  useEffect(() => onAlertsChanged(() => void reload()), [reload]);
  const waiting = (read.data ?? []).filter((one) => one.status === 'ACTIVE');
  const over = (read.data ?? []).filter((one) => one.status !== 'ACTIVE').slice(0, PAST);
  const next = nearest(waiting, (symbol) => quotes[symbol]?.bid);
  const price = (symbol: string, value: string) => showPrice(value, precisions[symbol]);

  const stop = (alert: PriceAlert) => {
    setStopping(alert.id);
    setError(null);
    api
      .delete<PriceAlert>(`/alerts/${alert.id}`, { idempotencyKey: `stop:${alert.id}` })
      .then(alertsChanged)
      .catch((caught: unknown) => setError(refusalText(caught, 'palerts.stopFailed', t)))
      .finally(() => setStopping(null));
  };
  const words = (alert: PriceAlert) =>
    t(alert.condition === 'ABOVE' ? 'palerts.risesTo' : 'palerts.fallsTo', {
      symbol: alert.symbol,
      price: price(alert.symbol, alert.price),
    });

  return (
    <View style={{ flex: 1 }}>
      <Stage title={t('screen.alerts')} back right={null}>
        <Text style={styles.count}>
          {read.data === null
            ? '…'
            : waiting.length === 0
              ? t('palerts.noneWaiting')
              : t('palerts.waiting', { n: waiting.length })}
        </Text>
        <Text style={styles.lead}>
          {next === null
            ? t('palerts.lead')
            : t('palerts.nearest', {
                symbol: next.alert.symbol,
                price: price(next.alert.symbol, next.alert.price),
                away: next.away,
              })}
        </Text>
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
          refreshControl={pull}
        >
          {error === null ? null : <ErrorNote message={error} />}
          {read.failed === null ? null : <ErrorNote message={t('palerts.loadFailed')} />}
          {note === null ? null : (
            <Card>
              <Row icon="check" tone="good" title={note} first last />
            </Card>
          )}
          {read.data === null ? (
            read.failed === null ? (
              <SkeletonRows rows={4} label={t('common.loading')} />
            ) : null
          ) : read.data.length === 0 ? (
            <Empty
              art="alerts"
              message={t('palerts.none')}
              hint={t('palerts.noneHint')}
              action={{ label: t('palerts.add'), onPress: () => setAdding({ symbol: null }) }}
            />
          ) : (
            <>
              {waiting.length === 0 ? null : (
                <Card title={t('palerts.active')}>
                  {waiting.map((alert, index) => {
                    const now = quotes[alert.symbol]?.bid;
                    const away = now === undefined ? null : awayFrom(alert.price, now);
                    return (
                      <Row
                        key={alert.id}
                        mark={<InstrumentBadge code={alert.symbol} size={38} />}
                        tone="plain"
                        title={words(alert)}
                        detail={
                          [
                            now === undefined || away === null
                              ? ''
                              : t('palerts.nowAway', { price: price(alert.symbol, now), away }),
                            alert.note ?? '',
                          ]
                            .filter((line) => line !== '')
                            .join('\n') || undefined
                        }
                        action={
                          <Chip
                            label={t('palerts.stop')}
                            accessibilityLabel={`${t('palerts.stop')}: ${words(alert)}`}
                            onPress={() => {
                              if (stopping === null) stop(alert);
                            }}
                          />
                        }
                        last={index === waiting.length - 1}
                      />
                    );
                  })}
                </Card>
              )}
              <Button
                label={t('palerts.add')}
                icon="plus"
                onPress={() => {
                  setNote(null);
                  setAdding({ symbol: null });
                }}
                style={{ marginTop: 0, marginBottom: theme.spacing(1.5) }}
              />
              {over.length === 0 ? null : (
                <Card title={t('palerts.past')}>
                  {over.map((alert, index) => (
                    <Row
                      key={alert.id}
                      mark={<InstrumentBadge code={alert.symbol} size={38} />}
                      tone="plain"
                      title={words(alert)}
                      detail={[
                        `${statusWords(alert.status, t)}, ${briefMoment(alert.triggeredAt ?? alert.createdAt)}`,
                        ...(alert.note === null ? [] : [alert.note]),
                      ].join('\n')}
                      last={index === over.length - 1}
                    />
                  ))}
                </Card>
              )}
            </>
          )}
        </ScrollView>
      </Screen>
      <BottomSheet visible={adding !== null} onClose={() => setAdding(null)}>
        {adding === null || instruments === null ? null : (
          <AlertSheet
            instruments={instruments.filter((one) => one.enabled)}
            symbol={adding.symbol}
            onSet={(alert) => {
              setAdding(null);
              setNote(
                t('palerts.isSet', {
                  symbol: alert.symbol,
                  price: price(alert.symbol, alert.price),
                }),
              );
              alertsChanged();
            }}
          />
        )}
      </BottomSheet>
    </View>
  );
}

function statusWords(status: string, t: (key: MessageKey) => string): string {
  const key = `palerts.status.${status}`;
  return key in MESSAGES.en ? t(key as MessageKey) : status;
}

const styles = themedStyles(() => ({
  count: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.display,
    letterSpacing: -0.8,
    marginTop: theme.spacing(1),
  },
  lead: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
    marginTop: 2,
  },
}));
