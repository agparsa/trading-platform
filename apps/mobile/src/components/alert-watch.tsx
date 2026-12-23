import { useCallback, useEffect, useRef } from 'react';
import { NotificationCategory } from '@tp/shared-types';
import type { PriceAlert } from './alert-sheet';
import { alertsChanged, askAgainAfter, onAlertsChanged, reached } from '../lib/alert-watch';
import { useLiveBook } from '../lib/live';
import { useSession } from '../lib/session';
import { pushMoment } from '../lib/trade-moments';
import { useRealtimeQuotes } from '../lib/use-realtime-quotes';

/**
 * Says a price alert went off, to somebody who has the app open.
 *
 * The server tells the phone by push, and an app built without the firm's push
 * keys, or on a phone that refused notices, never hears one: the alert went off
 * and was found the next time somebody opened the list. The prices are already
 * here, so when one reaches a level that is waited for the server is asked, and
 * what it says is shown and sounded, once. It draws nothing itself.
 */
export function AlertWatch(): null {
  const { api, signedIn, tradeSound } = useSession();
  const { quotes } = useRealtimeQuotes();
  const { status } = useLiveBook();
  const waiting = useRef<readonly PriceAlert[]>([]);
  const before = useRef<typeof quotes>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempts = useRef(new Map<string, number>());

  const look = useCallback(async () => {
    try {
      const { alerts } = await api.get<{ alerts: PriceAlert[] }>('/alerts');
      const watched = new Set(waiting.current.map((one) => one.id));
      waiting.current = alerts.filter((one) => one.status === 'ACTIVE');
      const off = alerts.filter((one) => one.status === 'TRIGGERED' && watched.has(one.id));
      for (const one of off) {
        tradeSound(`price-alert:${one.id}`, NotificationCategory.PRICE_ALERT);
        pushMoment({
          id: `level:${one.id}`,
          kind: 'level',
          symbol: one.symbol,
          side: null,
          price: one.price,
          volume: null,
          pnl: null,
          at: Date.now(),
        });
      }
      return off.length > 0;
    } catch {
      return false;
    }
  }, [api, tradeSound]);

  // What is waited for: on the way in, when the connection comes back, and when
  // one is set or stopped.
  useEffect(() => {
    if (!signedIn) {
      waiting.current = [];
      return;
    }
    if (status !== 'live') return;
    void look();
    return onAlertsChanged(() => void look());
  }, [look, signedIn, status]);

  useEffect(() => {
    const last = before.current;
    before.current = quotes;
    if (timer.current !== null) return;
    const due = reached(waiting.current, quotes, last);
    if (due.length === 0) return;
    const asked = Math.min(...due.map((one) => attempts.current.get(one.id) ?? 0));
    timer.current = setTimeout(() => {
      timer.current = null;
      for (const one of due) {
        attempts.current.set(one.id, (attempts.current.get(one.id) ?? 0) + 1);
      }
      void look().then((off) => {
        if (off) alertsChanged();
      });
    }, askAgainAfter(asked));
  }, [look, quotes]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );
  return null;
}
