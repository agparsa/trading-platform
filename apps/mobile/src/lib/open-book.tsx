import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAccounts } from './accounts';
import {
  answered,
  emptyBook,
  listed,
  rowsOf,
  type Book,
  type CloseAnswer,
  type LevelsAnswer,
} from './confirmed-book';
import { useLiveBook } from './live';
import { applyPnl } from './live-book';
import { useSession } from './session';

/** An open position, as `GET /positions` and the answer to a filled order give it. */
export interface OpenPosition {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'BUY' | 'SELL';
  readonly volume: string;
  readonly entryPrice: string;
  readonly currentPrice: string | null;
  readonly stopLoss: string | null;
  readonly takeProfit: string | null;
  readonly trailingStopDistance: string | null;
  /** Marked by the server. Null when no fresh price exists — never '0'. */
  readonly floatingPnl: string | null;
  readonly netFloatingPnl: string | null;
  readonly stale: boolean | null;
  readonly openedAt: string;
}

interface OpenBookValue {
  /** The selected account's open positions; `null` until the first answer. */
  readonly positions: readonly OpenPosition[] | null;
  /** The last refresh failed; what is shown is what was known before it. */
  readonly failed: boolean;
  reload(): Promise<void>;
  /** The server filled an order, and this is the position it opened. */
  opened(accountId: string, position: OpenPosition | undefined): void;
  /** The server closed these positions, or part of them. */
  closed(accountId: string, answers: readonly CloseAnswer[]): void;
  /** The server moved a position's stop, target or trail. */
  moved(accountId: string, answer: LevelsAnswer): void;
}

const OpenBookContext = createContext<OpenBookValue | null>(null);

/**
 * The open positions of the account on screen, once for the whole app.
 *
 * The Trade tab and the chart each fetched the same list for themselves, so
 * opening the chart asked again for what the tab beside it was showing, and a
 * position closed from one was still drawn by the other until both had asked
 * once more. One list, one refetch per change, and what the server answers to
 * a command is on every screen at once — `confirmed-book.ts` says how the two
 * are put together.
 */
export function OpenBookProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { api, signedIn } = useSession();
  const { selected } = useAccounts();
  const live = useLiveBook();
  const accountId = signedIn ? (selected?.id ?? null) : null;
  const [book, setBook] = useState<Book<OpenPosition>>(() => emptyBook(null));
  const [failed, setFailed] = useState(false);
  /**
   * Counts requests and answers in the order they happen on this phone. Not a
   * clock: a phone's clock is corrected backwards now and then, and all that
   * matters here is which came first.
   */
  const turn = useRef(0);
  /**
   * The newest P&L frame, and the one the list on screen is newer than.
   *
   * A frame carries no size and no time. Laid over a list that arrived after
   * it, it would put the result of a tenth of a lot beside what is left of it
   * after half was closed, until the next tick; so a frame counts only when it
   * came after the list, or after the close, that it is laid over.
   */
  const marks = accountId === null ? undefined : live.pnl[accountId];
  const newest = useRef(marks);
  newest.current = marks;
  const [outdated, setOutdated] = useState<typeof marks>(undefined);

  const reload = useCallback(async () => {
    if (accountId === null) return;
    const askedAt = ++turn.current;
    try {
      const rows = await api.get<OpenPosition[]>('/positions', { query: { accountId } });
      setBook((current) => listed(current, accountId, askedAt, rows));
      setOutdated(newest.current);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api, accountId]);

  // Another account, or nobody: that book is not this one's.
  useEffect(() => {
    setBook(emptyBook(accountId));
    setFailed(false);
  }, [accountId]);

  useEffect(() => {
    void reload();
  }, [reload, live.versions.positions]);

  /**
   * The answer goes in first and the list is asked for after it, so the list
   * that comes back includes it and takes its place.
   */
  const opened = useCallback(
    (of: string, position: OpenPosition | undefined) => {
      if (position !== undefined) {
        const at = ++turn.current;
        setBook((current) => answered(current, of, at, { kind: 'opened', row: position }));
      }
      void reload();
    },
    [reload],
  );
  const closed = useCallback(
    (of: string, answers: readonly CloseAnswer[]) => {
      const at = ++turn.current;
      setBook((current) =>
        answers.reduce(
          (held, answer) => answered(held, of, at, { kind: 'closed', answer }),
          current,
        ),
      );
      if (answers.some((answer) => !answer.fullyClosed)) setOutdated(newest.current);
      void reload();
    },
    [reload],
  );
  const moved = useCallback(
    (of: string, answer: LevelsAnswer) => {
      const at = ++turn.current;
      setBook((current) => answered(current, of, at, { kind: 'levels', answer }));
      void reload();
    },
    [reload],
  );

  /**
   * Marked by the newest P&L frame. Which positions exist comes from the list
   * and the answers; the figures on each follow the server's valuation.
   */
  const positions = useMemo(
    () =>
      book.accountId === accountId
        ? applyPnl(rowsOf(book), marks === outdated ? undefined : marks)
        : null,
    [book, accountId, marks, outdated],
  );

  const value = useMemo<OpenBookValue>(
    () => ({ positions, failed, reload, opened, closed, moved }),
    [positions, failed, reload, opened, closed, moved],
  );
  return <OpenBookContext.Provider value={value}>{children}</OpenBookContext.Provider>;
}

export function useOpenBook(): OpenBookValue {
  const value = useContext(OpenBookContext);
  if (value === null) throw new Error('useOpenBook must be used inside an OpenBookProvider');
  return value;
}
