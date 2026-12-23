'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import type { ApiClient } from '@tp/api-client';
import type {
  ExternalProvider,
  ExternalProvidersResponse,
  MarketStatusDto,
  NotificationPreferenceDto,
  NotificationSettingsDto,
  SignInMethodsResponse,
} from '@tp/shared-types';
import { barWindow, RESOLUTION_MINUTES, tradeCardWindow, type Resolution } from '@tp/chart-core';
import { money, trading } from './askings';
import { withClosed, withLevels, type CloseAnswer, type LevelsAnswer } from './confirmed-answers';
import { useSession } from './session';

/**
 * REST snapshots.
 *
 * The socket says *that* something changed; these queries say *what* the state
 * is. Lists are never assembled from frames — a client that missed a frame would
 * then be quietly wrong about which positions it holds, which is the one thing a
 * terminal may not be. Every mutation and every socket notification invalidates
 * the affected snapshot instead.
 *
 * There is deliberately no refetch interval. Polling is not the update
 * mechanism here; the socket is.
 */

export interface PositionRow {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  status: string;
  volume: string;
  initialVolume: string;
  entryPrice: string;
  currentPrice: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  trailingStopDistance: string | null;
  highWaterPrice: string | null;
  margin: string;
  commission: string;
  swap: string;
  realizedPnl: string;
  closeReason: string | null;
  openedAt: string;
  closedAt: string | null;
}

export interface TradeRow {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  entryPrice: string;
  exitPrice: string;
  entryTime: string;
  exitTime: string;
  grossPnl: string;
  /** Opening-leg commission apportioned to this closed volume. */
  entryCommission: string;
  /** Closing-leg commission. */
  exitCommission: string;
  /** The round trip's total: entry + exit. */
  commission: string;
  swap: string;
  /** grossPnl - commission + swap. Reconciles with the balance change. */
  netPnl: string;
  closeReason: string | null;
}

export interface OrderRow {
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

export interface SymbolRow {
  code: string;
  description: string;
  /** The platform's grouping, when the API is new enough to send it. */
  category?: string | null;
  quoteCurrency: string;
  contractSize: string;
  tickSize: string;
  pricePrecision: number;
  volumeStep: string;
  volumePrecision: number;
  minVolume: string;
  maxVolume: string;
  marginRate: string;
  commissionPerLot: string;
  swapLongPerLot: string;
  swapShortPerLot: string;
  enabled: boolean;
  sessionOpen: boolean;
  /** Why the market is shut and when it is not, when the API is new enough (§36). */
  market?: MarketStatusDto;
}

export interface SessionWindow {
  /** 0 = Sunday .. 6 = Saturday. */
  day: number;
  openMinute: number;
  closeMinute: number;
}

export interface TradingSession {
  symbol: string;
  /** IANA zone the windows are expressed in. */
  timezone: string;
  windows: SessionWindow[];
}

/** One instrument with its trading session, from `GET /symbols/:code`. */
export interface SymbolDetail extends SymbolRow {
  session: TradingSession;
}

export interface AccountSummary {
  id: string;
  number: string;
  type: string;
  status: string;
  currency: string;
  balance: string;
  leverage: number;
  createdAt: string;
  /** The fee schedule's rates when the account is on one; `null` means the instrument's own. */
  commission?: { default: string | null; bySymbol: Record<string, string> } | null;
}

export interface AccountStateResponse {
  accountId: string;
  currency: string;
  balance: string;
  equity: string;
  floatingPnl: string;
  usedMargin: string;
  freeMargin: string;
  marginLevel: string | null;
  /** Used margin as a share of equity. `null` when there is no equity to divide by. */
  marginUtilisation: string | null;
  /** Sum of absolute notional across open positions, in account currency. */
  grossExposure: string;
  /** Present on the REST snapshot only; tick frames omit it. See realtime-store. */
  realizedPnlToday?: string;
  realizedPnlTotal?: string;
  realizedSince?: number;
  openPositions: number;
  updatedAt: number;
  positions: Array<{
    positionId: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    volume: string;
    entryPrice: string;
    currentPrice: string | null;
    floatingPnl: string;
    commission: string;
    swap: string;
    netPnl: string;
    margin: string;
    stale: boolean;
  }>;
}

export interface QuoteRow {
  symbol: string;
  bid: string;
  ask: string;
  spread: string;
  timestamp: number;
}

export interface PendingOrderRow {
  orderId: string;
  status: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  volume: string;
  /** The resting price; for a STOP_LIMIT, its limit. */
  price: string;
  /** A STOP_LIMIT's stop; `null` on other types (and from an API older than the field). */
  stopPrice?: string | null;
  /** When a STOP_LIMIT's stop was reached and it began resting as a limit. */
  activatedAt?: string | null;
  stopLoss: string | null;
  takeProfit: string | null;
  trailingStopDistance: string | null;
  timeInForce: string;
  expiresAt: string | null;
  createdAt: string;
}

export const queryKeys = {
  symbols: ['symbols'] as const,
  quotes: ['quotes'] as const,
  accounts: ['accounts'] as const,
  accountState: (accountId: string) => ['account-state', accountId] as const,
  positions: (accountId: string, includeClosed: boolean) =>
    ['positions', accountId, includeClosed] as const,
  trades: (accountId: string) => ['trades', accountId] as const,
  orders: (accountId: string) => ['orders', accountId] as const,
  pending: (accountId: string) => ['pending-orders', accountId] as const,
  permissions: ['permissions', 'me'] as const,
  wallets: ['wallets'] as const,
  walletTransactions: (walletId: string) => ['wallet-transactions', walletId] as const,
  payments: ['payments'] as const,
  paymentProviders: ['payment-providers'] as const,
  kyc: ['kyc'] as const,
  withdrawals: ['withdrawals'] as const,
  withdrawalTerms: (currency: string) => ['withdrawal-terms', currency] as const,
  apiKeys: ['api-keys'] as const,
  securityEvents: ['security-events'] as const,
  externalProviders: ['external-providers'] as const,
  signInMethods: ['sign-in-methods'] as const,
  addresses: ['addresses'] as const,
  features: ['features'] as const,
  ledger: (accountId: string) => ['ledger', accountId] as const,
  orderLog: (accountId: string) => ['order-log', accountId] as const,
};

/** Everything a trading event can invalidate, in one place. */
export function invalidateTradingState(client: QueryClient, accountId: string): void {
  void client.invalidateQueries({ queryKey: ['positions', accountId] });
  void client.invalidateQueries({ queryKey: queryKeys.trades(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.orders(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.pending(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.accountState(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.ledger(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.orderLog(accountId) });
  void client.invalidateQueries({ queryKey: queryKeys.accounts });
}

/**
 * The same, but answered only once the position and resting-order lists hold
 * the server's new values.
 *
 * For a command whose screen draws a "waiting" state until it is confirmed: a
 * moved stop line that cleared its waiting mark the moment the request
 * returned would snap back to the old value for the length of the refetch and
 * then jump forward — looking, for a few hundred milliseconds, like a refusal.
 * Joins a refetch already running rather than starting a second.
 */
export function settleTradingState(client: QueryClient, accountId: string): Promise<void> {
  invalidateTradingState(client, accountId);
  return Promise.all(
    [['positions', accountId], queryKeys.pending(accountId)].map((queryKey) =>
      client.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false }),
    ),
  ).then(() => undefined);
}

/**
 * What this login may do, according to the server.
 *
 * Asked rather than computed. It used to be computed — `roleHasPermissions`
 * against the compile-time table, with a comment explaining that this was the
 * same table the server enforced with. That stopped being true the moment
 * grants became rows a tenant can edit, and the failure would have been silent
 * in the worse direction: a capability an administrator had *removed* would
 * still have had its button on screen, and the trader would have found out from
 * a refusal.
 *
 * Still only about what is offered. The server decides, on every call.
 */
export function usePermissions() {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.permissions,
    queryFn: () => api.get<{ role: string; permissions: string[] }>('/permissions/me'),
    // Grants change rarely and a stale answer only mis-offers a control the
    // server will still refuse, so this is worth caching for a while.
    staleTime: 5 * 60 * 1000,
  });
}

export function useSymbols() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.symbols,
    queryFn: () => api.get<SymbolRow[]>('/symbols'),
    enabled: accessToken !== null,
    // Contract specifications change when an administrator edits them, which is
    // not a per-tick event. Refetching them on every trade would be noise.
    staleTime: 5 * 60_000,
  });
}

/**
 * One snapshot of every quote, so the watchlist has prices before the first
 * tick arrives. After that the socket carries them.
 */
/**
 * One instrument in full, including its session.
 *
 * The list endpoint omits session windows — it is read on every terminal load
 * and most callers do not need them. The chart does, so it asks for the one
 * instrument it is showing.
 */
export function useSymbolDetail(code: string | null) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['symbol', code ?? 'none'],
    queryFn: () => api.get<SymbolDetail>(`/symbols/${code ?? ''}`),
    enabled: code !== null && accessToken !== null,
    staleTime: 5 * 60_000,
  });
}

/** `pollMs` re-reads it on a schedule, for a page with no socket to carry the ticks. */
export function useQuoteSnapshot(pollMs?: number) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.quotes,
    queryFn: () => api.get<QuoteRow[]>('/market/quotes'),
    enabled: accessToken !== null,
    staleTime: 30_000,
    ...(pollMs === undefined ? {} : { refetchInterval: pollMs }),
  });
}

/**
 * How each instrument has moved today, from the server.
 *
 * Refetched on an interval, and this is the one place polling is right: the
 * reference is the previous *daily* close, so the figure changes when the price
 * changes — which the socket already reports — and when the day rolls, which
 * nothing reports. A minute is far finer than either.
 */
export interface MarketStatsRow {
  symbol: string;
  open: string | null;
  high: string | null;
  low: string | null;
  last: string | null;
  reference: string | null;
  referenceKind: 'PREVIOUS_CLOSE' | 'SESSION_OPEN' | 'NONE';
  change: string | null;
  changePercent: string | null;
}

export function useMarketStats() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['market-stats'],
    queryFn: () => api.get<MarketStatsRow[]>('/market/stats'),
    enabled: accessToken !== null,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

export function useAccounts() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.accounts,
    queryFn: () => api.get<AccountSummary[]>('/accounts'),
    enabled: accessToken !== null,
  });
}

/**
 * An account's state. `pollMs` re-reads it on a schedule, for a screen with no
 * socket (the dashboard); the terminal leaves it off and takes the socket's
 * frames instead.
 */
export function useAccountState(accountId: string | null, pollMs?: number) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.accountState(accountId ?? 'none'),
    queryFn: () => api.get<AccountStateResponse>(`/accounts/${accountId ?? ''}/state`),
    enabled: accountId !== null,
    ...(pollMs === undefined ? {} : { refetchInterval: pollMs }),
  });
}

export function usePositions(accountId: string | null, includeClosed = false) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.positions(accountId ?? 'none', includeClosed),
    queryFn: () =>
      api.get<PositionRow[]>('/positions', {
        query: { accountId: accountId ?? '', includeClosed: String(includeClosed), limit: 200 },
      }),
    enabled: accountId !== null,
  });
}

export function useTrades(accountId: string | null, enabled = true) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.trades(accountId ?? 'none'),
    queryFn: () =>
      api.get<TradeRow[]>('/trades', { query: { accountId: accountId ?? '', limit: 200 } }),
    enabled: accountId !== null && enabled,
  });
}

export function useOrders(accountId: string | null, enabled = true) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.orders(accountId ?? 'none'),
    queryFn: () =>
      api.get<OrderRow[]>('/orders', { query: { accountId: accountId ?? '', limit: 200 } }),
    enabled: accountId !== null && enabled,
  });
}

/** Resting LIMIT and STOP orders that have not fired. */
export function usePendingOrders(accountId: string | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.pending(accountId ?? 'none'),
    queryFn: () =>
      api.get<PendingOrderRow[]>('/orders/pending', { query: { accountId: accountId ?? '' } }),
    enabled: accountId !== null,
  });
}

export interface OpenPositionInput extends CommandInput {
  accountId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  stopLoss: string | null;
  takeProfit: string | null;
  /** A trail from the fill onward, in price units; omitted when none was asked for. */
  trailingStopDistance?: string;
}

/**
 * Every mutation carries an idempotency key.
 *
 * The key is minted once per attempt, not per retry: a network failure that the
 * client retries must not be able to open a second position, and neither must a
 * trader who presses again because nothing came back (`Asking`). `ApiClient` refuses
 * to send a mutation without one.
 *
 * A caller may supply the key instead, as `commandId`. That is not a second way
 * of doing the same thing: the order ticket needs to *know* the key so it can
 * record what became of the attempt, and minting one here and returning it
 * separately would leave a window in which the request had been sent and the
 * ticket did not yet know under which id. It is stripped from the body — it is
 * a header, and echoing it into the payload would make one attempt's request
 * differ from a retry's for no reason.
 */
export interface CommandInput {
  /** Idempotency key for this attempt. Minted here when omitted. */
  commandId?: string;
}

function mutate<TInput extends CommandInput, TResult>(
  api: ApiClient,
  /** What is asked, so that the same words about two things are two askings. */
  kind: string,
  /**
   * `input` is typed without `commandId`, because it has none: it was typed
   * as the whole `TInput` through a cast, so every body sent through here
   * claimed a field the server's strict schemas would refuse — true of the
   * type, false of the request. `smoke:contracts` compares the type of each
   * body with the schema its route accepts; a type that lies defeats it.
   */
  run: (api: ApiClient, input: Omit<TInput, 'commandId'>, key: string) => Promise<TResult>,
) {
  return (input: TInput) => {
    const { commandId, ...body } = input;
    // Named by the caller, the attempt is the caller's to remember as well.
    return commandId === undefined
      ? trading.ask([kind, body], (key) => run(api, body, key))
      : run(api, body, commandId);
  };
}

/** What `POST /orders` answers with. A market order that filled names its position. */
export interface OrderAck {
  orderId: string;
  positionId?: string;
  status: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  volume: string;
  price: string;
  executedAt?: string;
  /** The position a market fill opened, as `GET /positions` serves it. */
  position?: PositionRow;
}

export function useOpenPosition(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<OpenPositionInput, OrderAck>(api, 'open', (client_, input, key) =>
      client_.post<OrderAck>('/orders', input, { idempotencyKey: key }),
    ),
    onSuccess: (ack) => {
      if (accountId === null) return;
      /**
       * The server's own row for the position this fill opened, put in the
       * list at once — the answer already carries it, and waiting for the
       * refetch below put a visible pause between "filled" and the position
       * appearing. Only what the server sent: nothing here is made up, and
       * the refetch then replaces the list with the authoritative one.
       */
      if (ack.position !== undefined) {
        const opened = ack.position;
        client.setQueryData<PositionRow[]>(queryKeys.positions(accountId, false), (rows) =>
          rows === undefined || rows.some((row) => row.id === opened.id) ? rows : [opened, ...rows],
        );
      }
      invalidateTradingState(client, accountId);
    },
  });
}

export function useClosePosition(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<CommandInput & { positionId: string; volume: string | null }, CloseAnswer>(
      api,
      'close',
      (client_, input, key) =>
        client_.post<CloseAnswer>(
          `/positions/${input.positionId}/close`,
          input.volume === null ? {} : { volume: input.volume },
          { idempotencyKey: key },
        ),
    ),
    onSuccess: (answer) => {
      if (accountId !== null) noteClosed(client, accountId, [answer]);
    },
  });
}

/**
 * The closes the server has just answered, off the list at once; then
 * everything they changed is asked for again.
 */
function noteClosed(client: QueryClient, accountId: string, answers: readonly CloseAnswer[]): void {
  client.setQueryData<PositionRow[]>(queryKeys.positions(accountId, false), (rows) =>
    withClosed(rows, answers),
  );
  invalidateTradingState(client, accountId);
}

export interface CloseAllOutcome {
  asked: number;
  closed: CloseAnswer[];
  /** Still open, each with the reason. Not atomic, and the shape says so. */
  refused: { positionId: string; code: string; message: string }[];
}

/**
 * Close everything on the account, as one server command.
 *
 * It used to be a loop here: one request per position, partial failure
 * swallowed by the browser. A dropped connection halfway through left the rest
 * open under a screen that said the button had been pressed, and the platform
 * had no record that "close everything" had ever been asked for.
 *
 * The command is deliberately not atomic — each close takes its own lock,
 * quote and ledger entry — so the caller reads `refused` rather than a boolean.
 */
export function useCloseAllPositions(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<
      CommandInput & { accountId: string; positionIds?: readonly string[] },
      CloseAllOutcome
    >(api, 'close-all', (client_, input, key) =>
      client_.post<CloseAllOutcome>(
        '/positions/close-all',
        // Named, the same command closes only those — the trader's selection —
        // and answers for every name; omitted, it closes everything open.
        input.positionIds === undefined
          ? { accountId: input.accountId }
          : { accountId: input.accountId, positionIds: [...input.positionIds] },
        { idempotencyKey: key },
      ),
    ),
    onSuccess: (outcome) => {
      if (accountId !== null) noteClosed(client, accountId, outcome.closed);
    },
  });
}

export interface ModifyInput extends CommandInput {
  positionId: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
  trailingStopDistance?: string | null;
}

export function useModifyPosition(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<ModifyInput, LevelsAnswer>(api, 'levels', (client_, input, key) => {
      const { positionId, ...body } = input;
      return client_.patch<LevelsAnswer>(`/positions/${positionId}`, body, { idempotencyKey: key });
    }),
    /**
     * The answer says where the levels are, so the line stands at its new
     * price from the moment the server confirmed it — not after another
     * request, which is what `settleTradingState` waits for where the answer
     * cannot say.
     */
    onSuccess: (answer) => {
      if (accountId === null) return;
      client.setQueryData<PositionRow[]>(queryKeys.positions(accountId, false), (rows) =>
        withLevels(rows, answer),
      );
      invalidateTradingState(client, accountId);
    },
  });
}

export function useReversePosition(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<CommandInput & { positionId: string }, unknown>(
      api,
      'reverse',
      (client_, input, key) =>
        client_.post(`/positions/${input.positionId}/reverse`, {}, { idempotencyKey: key }),
    ),
    onSuccess: () => {
      if (accountId !== null) invalidateTradingState(client, accountId);
    },
  });
}

export interface AccountSettings {
  marginCallLevelPercent: string;
  stopOutLevelPercent: string;
  maxPositionVolume: string | null;
  maxOpenPositions: number | null;
  maxGrossNotional: string | null;
  maxSymbolNetVolume: string | null;
}

/**
 * Risk thresholds for the account.
 *
 * The terminal reads these to colour the margin level, never to enforce
 * anything: the stop-out decision belongs to the server, and a browser that
 * disagrees is simply wrong on screen rather than dangerous.
 */
export function useAccountSettings(accountId: string | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['account-settings', accountId ?? 'none'],
    queryFn: () => api.get<AccountSettings>(`/accounts/${accountId ?? ''}/settings`),
    enabled: accountId !== null,
    staleTime: 5 * 60_000,
  });
}

export interface CandleRow {
  symbol: string;
  resolution: string;
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  /** Where the bar's prices came from; absent when not recorded. */
  source?: string;
}

/**
 * Historical bars for one instrument.
 *
 * `from`/`to` are rounded to the bar boundary rather than taken from the wall
 * clock, so the query key changes once per bar instead of on every render —
 * otherwise React Query would treat each render as a new query and refetch the
 * whole series continuously.
 */
/**
 * The resolutions this deployment serves, from the server, so the row of
 * timeframe buttons offers nothing that would open an empty chart. Until the
 * answer arrives the row shows the platform's whole vocabulary — a short flash
 * of a button that may then disappear, preferred to no buttons at all.
 */
export function useResolutions() {
  const { api } = useSession();
  return useQuery({
    queryKey: ['market', 'resolutions'],
    queryFn: () => api.get<{ resolutions: Resolution[] }>('/market/resolutions'),
    staleTime: Number.POSITIVE_INFINITY,
    select: (data) => data.resolutions,
  });
}

export function useCandles(symbol: string | null, resolution: string, bars = 400) {
  const { api } = useSession();
  const { fromMs, toMs } = barWindow(resolution, bars, Date.now());

  return useQuery({
    queryKey: ['candles', symbol ?? 'none', resolution, fromMs],
    queryFn: () =>
      api.get<CandleRow[]>('/market/candles', {
        query: { symbol: symbol ?? '', resolution, from: fromMs, to: toMs },
      }),
    enabled: symbol !== null,
    // The in-progress bar arrives over the socket; this series only needs
    // refetching when the window itself moves on.
    staleTime: (RESOLUTION_MINUTES[resolution] ?? 1) * 60_000,
  });
}

/**
 * The bars a closed trade's share card draws. They are history and do not
 * change, so they are read once; nothing is asked until the served timeframes
 * are known.
 */
export function useTradeCardBars(
  trade: Pick<TradeRow, 'symbol' | 'entryTime' | 'exitTime'>,
  served: readonly Resolution[] | undefined,
) {
  const { api } = useSession();
  const { resolution, fromMs, toMs } = tradeCardWindow(
    Date.parse(trade.entryTime),
    Date.parse(trade.exitTime),
    served,
  );
  return useQuery({
    queryKey: ['candles', 'trade-card', trade.symbol, resolution, fromMs, toMs],
    queryFn: () =>
      api.get<CandleRow[]>('/market/candles', {
        query: { symbol: trade.symbol, resolution, from: fromMs, to: toMs },
      }),
    enabled: served !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export interface PlacePendingInput extends CommandInput {
  accountId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  volume: string;
  /** The resting price; for a STOP_LIMIT, the limit. */
  price: string;
  /** A STOP_LIMIT's stop; sent for that type only. */
  stopPrice?: string;
  stopLoss: string | null;
  takeProfit: string | null;
  /** Carried on the order; the position opens with it when the order fills. */
  trailingStopDistance?: string;
  timeInForce: 'GTC' | 'DAY' | 'GTD';
}

export function usePlacePending(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<PlacePendingInput, PendingOrderRow>(api, 'pending', (client_, input, key) =>
      client_.post<PendingOrderRow>('/orders/pending', input, { idempotencyKey: key }),
    ),
    onSuccess: () => {
      if (accountId !== null) invalidateTradingState(client, accountId);
    },
  });
}

export function useCancelPending(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<CommandInput & { orderId: string }, unknown>(
      api,
      'cancel',
      (client_, input, key) => client_.delete(`/orders/${input.orderId}`, { idempotencyKey: key }),
    ),
    onSuccess: () => {
      if (accountId !== null) invalidateTradingState(client, accountId);
    },
  });
}

export interface ModifyPendingInput extends CommandInput {
  orderId: string;
  price?: string;
  /** A STOP_LIMIT's stop, while it has not been reached. */
  stopPrice?: string;
  volume?: string;
  stopLoss?: string | null;
  takeProfit?: string | null;
}

export function useModifyPending(accountId: string | null) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutate<ModifyPendingInput, unknown>(api, 'modify', (client_, input, key) => {
      const { orderId, ...body } = input;
      return client_.patch(`/orders/${orderId}`, body, { idempotencyKey: key });
    }),
    // Answered once the lists hold the new value — see settleTradingState.
    onSuccess: () => (accountId === null ? undefined : settleTradingState(client, accountId)),
  });
}

// ─── Notifications ─────────────────────────────────────────────────────────

export interface NotificationRow {
  id: string;
  kind: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  body: string;
  data: unknown;
  accountId: string | null;
  readAt: string | null;
  createdAt: string;
}

/**
 * The notices the server has written for this user.
 *
 * Polled slowly rather than pushed, and only while the panel is open. A
 * notification is *already* the durable record — it was written precisely so it
 * would survive the browser being shut — so there is nothing for a socket frame
 * to add except a second delivery path to keep in step with the first.
 *
 * The one push that matters, a risk transition, arrives on the socket anyway and
 * raises a toast; this is what the trader reads afterwards.
 */
export function useNotifications(enabled = true) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<NotificationRow[]>('/notifications', { query: { limit: 50 } }),
    enabled: accessToken !== null && enabled,
    staleTime: 30_000,
    refetchInterval: enabled ? 60_000 : false,
  });
}

export function useMarkRead() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string }) =>
      api.post(`/notifications/${input.id}/read`, {}, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useMarkAllRead() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post('/notifications/read-all', {}, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export interface WalletRow {
  id: string;
  currency: string;
  balance: string;
  status: string;
}

export interface WalletTransactionRow {
  id: string;
  type: string;
  amount: string;
  balanceAfter: string;
  currency: string;
  accountId: string | null;
  description: string | null;
  createdAt: string;
}

export function useWallets() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.wallets,
    queryFn: () => api.get<{ wallets: WalletRow[] }>('/wallet'),
    enabled: accessToken !== null,
  });
}

export function useWalletTransactions(walletId: string | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.walletTransactions(walletId ?? 'none'),
    queryFn: () =>
      api.get<{ transactions: WalletTransactionRow[] }>(`/wallet/${walletId ?? ''}/transactions`),
    enabled: walletId !== null,
  });
}

/**
 * Moves money between a wallet and a trading account.
 *
 * No currency in the request. The amount is in the account's currency, because
 * both pots are — see the endpoint. Every snapshot that could have changed is
 * invalidated: the wallet, its movements, the account list and that account's
 * state, because a transfer changes the balance and therefore the free margin
 * the ticket is about to size an order against.
 */
export function useWalletTransfer() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      accountId: string;
      direction: 'to-account' | 'to-wallet';
      amount: string;
    }) =>
      money.ask(['move', input], (key) =>
        api.post<{ wallet: WalletRow; accountBalance: string }>('/wallet/transfer', input, {
          idempotencyKey: key,
        }),
      ),
    onSuccess: (_result, input) => {
      void client.invalidateQueries({ queryKey: queryKeys.wallets });
      void client.invalidateQueries({ queryKey: ['wallet-transactions'] });
      void client.invalidateQueries({ queryKey: queryKeys.accounts });
      void client.invalidateQueries({ queryKey: queryKeys.accountState(input.accountId) });
      void client.invalidateQueries({ queryKey: queryKeys.ledger(input.accountId) });
    },
  });
}

export interface LedgerEntryRow {
  id: string;
  type: string;
  /** Signed: positive credited the account, negative debited it. */
  amount: string;
  balanceAfter: string;
  currency: string;
  description: string | null;
  createdAt: string;
}

/** The size of one page of balance history. */
export const LEDGER_PAGE = 50;

/**
 * An account's balance history, newest first, a page at a time.
 *
 * Paged rather than read whole: the ledger is append-only and grows with
 * every fill, commission and swap, and the oldest pages are the ones least
 * often wanted. The server's cursor is the last entry's id; it orders by
 * `(created_at, id)`, so a boundary inside entries sharing one instant
 * neither repeats nor skips one.
 */
export function useLedger(accountId: string | null) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: queryKeys.ledger(accountId ?? 'none'),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<{ entries: LedgerEntryRow[]; nextCursor?: string }>(
        `/accounts/${accountId ?? ''}/ledger`,
        {
          query: {
            limit: LEDGER_PAGE,
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
      ),
    getNextPageParam: (page) => page.nextCursor,
    enabled: accountId !== null,
  });
}

/** One recorded state change of an order, as its owner may read it. */
export interface OrderEventRow {
  type: string;
  fromStatus: string | null;
  toStatus: string;
  /** The order's own facts only — the server drops the venue's side. */
  payload: Record<string, unknown>;
  at: string;
}

/**
 * An order's trail, read when somebody opens it: what happened, in the order
 * it happened, including the reason it was refused or cancelled.
 */
export function useOrderEvents(orderId: string | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['order-events', orderId ?? 'none'],
    queryFn: () => api.get<OrderEventRow[]>(`/orders/${orderId ?? ''}/events`),
    enabled: orderId !== null,
  });
}

export interface PaymentRow {
  id: string;
  provider: string;
  amount: string;
  currency: string;
  status: string;
  instructions: string | null;
  failureReason: string | null;
  expiresAt: string;
  settledAt: string | null;
  createdAt: string;
}

/**
 * What this deployment can take money through.
 *
 * Asked of the server rather than written down here. A client that offered a
 * provider the server does not have would produce a form that fails on submit,
 * and a deployment with only the manual bank transfer should say so plainly
 * rather than showing card logos nothing behind them can charge.
 */
export function usePaymentProviders() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.paymentProviders,
    queryFn: () => api.get<{ providers: string[] }>('/payments/providers'),
    enabled: accessToken !== null,
    staleTime: 5 * 60 * 1000,
  });
}

export function usePayments() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.payments,
    queryFn: () => api.get<{ payments: PaymentRow[] }>('/payments'),
    enabled: accessToken !== null,
  });
}

/**
 * Starts a deposit.
 *
 * Deliberately does **not** invalidate the wallet. Starting a payment moves no
 * money — the balance changes when the provider says it has the funds, or when
 * somebody here matches a bank transfer — and refetching the wallet on submit
 * would suggest a screen where a number was about to go up.
 */
export function useStartPayment() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { provider: string; amount: string; currency: string }) =>
      money.ask(['deposit', input], (key) =>
        api.post<PaymentRow>('/payments', input, { idempotencyKey: key }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.payments });
    },
  });
}

export interface KycDocumentRow {
  id: string;
  kind: string;
  contentType: string;
  sizeBytes: number;
  filename: string | null;
  uploadedAt: string;
  purged: boolean;
  current: boolean;
}

export interface KycView {
  status: string;
  reason: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  expiresAt: string | null;
  verified: boolean;
  canSubmit: boolean;
  missing: string[];
  documents: KycDocumentRow[];
}

/** `asked` is whether this firm verifies identities: the route does not answer where it does not. */
export function useKyc(asked = true) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.kyc,
    queryFn: () => api.get<KycView>('/kyc'),
    enabled: asked && accessToken !== null,
  });
}

/**
 * Uploads one document as bytes.
 *
 * The file goes up as itself, under its own type. What the server records is
 * what the bytes turn out to be, not what the browser called them — so a file
 * the server refuses is refused with a reason, not stored under a wrong label.
 */
export function useUploadKycDocument() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, file }: { kind: string; file: File }) =>
      api.putBytes<KycDocumentRow>(`/kyc/documents/${kind}`, file, {
        contentType: file.type,
        filename: file.name,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.kyc });
    },
  });
}

export function useSubmitKyc() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<KycView>('/kyc/submit', {}, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.kyc });
    },
  });
}

export interface WithdrawalRow {
  id: string;
  walletId: string;
  amount: string;
  currency: string;
  status: string;
  destinationHint: string;
  reason: string | null;
  providerReference: string | null;
  canCancel: boolean;
  createdAt: string;
  approvedAt: string | null;
  decidedAt: string | null;
}

export interface WithdrawalTerms {
  minimum: string;
  maximum: string;
  dailyLimit: string | null;
  remainingToday: string | null;
  cooldownHours: number;
  nextAllowedAt: string | null;
  identityRequired: boolean;
  identityVerified: boolean;
}

export function useWithdrawalTerms(currency: string) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.withdrawalTerms(currency),
    queryFn: () => api.get<WithdrawalTerms>('/withdrawals/terms', { query: { currency } }),
    enabled: accessToken !== null,
  });
}

export function useWithdrawals() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.withdrawals,
    queryFn: () => api.get<{ withdrawals: WithdrawalRow[] }>('/withdrawals'),
    enabled: accessToken !== null,
  });
}

/**
 * Asks for money out. The wallet is debited the moment this succeeds, so the
 * wallet and its movements are refetched — the balance the person sees must be
 * what they can still use, not what they had before asking.
 */
export function useRequestWithdrawal() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { walletId: string; amount: string; destination: string }) =>
      money.ask(['withdraw', input], (key) =>
        api.post<WithdrawalRow>('/withdrawals', input, { idempotencyKey: key }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.withdrawals });
      void client.invalidateQueries({ queryKey: ['withdrawal-terms'] });
      void client.invalidateQueries({ queryKey: queryKeys.wallets });
      void client.invalidateQueries({ queryKey: ['wallet-transactions'] });
    },
  });
}

export function useCancelWithdrawal() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string }) =>
      money.ask(['cancel', id], (key) =>
        api.post<WithdrawalRow>(`/withdrawals/${id}/cancel`, {}, { idempotencyKey: key }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.withdrawals });
      void client.invalidateQueries({ queryKey: ['withdrawal-terms'] });
      void client.invalidateQueries({ queryKey: queryKeys.wallets });
      void client.invalidateQueries({ queryKey: ['wallet-transactions'] });
    },
  });
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

export interface ApiKeyRow {
  id: string;
  name: string;
  fingerprint: string;
  permissions: string[];
  rateLimitPerMinute: number;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  createdAt: string;
  usage7d: { requests: number; refused: number; throttled: number };
}

export function useApiKeys() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: () => api.get<{ keys: ApiKeyRow[] }>('/api-keys'),
    enabled: accessToken !== null,
  });
}

/**
 * Mints a key. The response is the only time the secret exists on this side
 * of the wire; the caller shows it once and keeps it in component state, never
 * in the query cache, so a later refetch cannot bring it back.
 */
export function useMintApiKey() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      permissions: string[];
      expiresInDays?: number;
      rateLimitPerMinute?: number;
      password: string;
    }) =>
      api.post<{ key: ApiKeyRow; token: string }>('/api-keys', input, {
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.apiKeys });
    },
  });
}

export function useRevokeApiKey() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) =>
      api.post<ApiKeyRow>(`/api-keys/${id}/revoke`, reason === undefined ? {} : { reason }, {
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.apiKeys });
    },
  });
}

// ---- Security feed --------------------------------------------------------

export interface SecurityEventRow {
  id: string;
  kind: string;
  severity: 'INFO' | 'NOTICE' | 'WARNING';
  at: string;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  /** Somebody other than you did it: staff, or the platform. */
  byOther: boolean;
  details: Record<string, unknown> | null;
}

/** What has happened to your own account, newest first. */
export function useSecurityEvents(limit = 50) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: [...queryKeys.securityEvents, limit] as const,
    queryFn: () => api.get<{ events: SecurityEventRow[] }>(`/security/events?limit=${limit}`),
    enabled: accessToken !== null,
    refetchInterval: 60_000,
  });
}

/** Which providers this deployment offers for signing in. Configuration: it changes with a deploy. */
export function useExternalProviders() {
  const { api } = useSession();
  return useQuery({
    queryKey: queryKeys.externalProviders,
    queryFn: () => api.get<ExternalProvidersResponse>('/auth/external/providers'),
    staleTime: Infinity,
    // Nobody is kept from their password by not knowing what else there is.
    retry: false,
  });
}

/** Every way into the signed-in person's account: a password or none, and what is connected. */
export function useSignInMethods() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.signInMethods,
    queryFn: () => api.get<SignInMethodsResponse>('/auth/external'),
    enabled: accessToken !== null,
  });
}

export function useDisconnectProvider() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (provider: ExternalProvider) =>
      api.delete<SignInMethodsResponse>(`/auth/external/${provider}`, {
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (methods) => {
      client.setQueryData(queryKeys.signInMethods, methods);
      void client.invalidateQueries({ queryKey: queryKeys.securityEvents });
    },
  });
}

/** A first password, for an account that was opened through a provider. */
export function useChooseFirstPassword() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (newPassword: string) =>
      api.post('/auth/password/first', { newPassword }, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.signInMethods });
      void client.invalidateQueries({ queryKey: queryKeys.securityEvents });
    },
  });
}

/**
 * Changes the password. The server ends every session with it, this one
 * included — whoever else knew the old one is out — so the caller signs out.
 */
export function useChangePassword() {
  const { api } = useSession();
  return useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      api.post('/auth/password', input, { idempotencyKey: crypto.randomUUID() }),
  });
}

export interface AddressRow {
  ipAddress: string;
  devices: string[];
  sessions: number;
  firstSeenAt: string;
  lastSeenAt: string;
  current: boolean;
  active: boolean;
}

/** Where this account has been signed in from: one row per address. */
export function useAddresses() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.addresses,
    queryFn: () => api.get<AddressRow[]>('/auth/addresses'),
    enabled: accessToken !== null,
    refetchInterval: 60_000,
  });
}

/** What the firm has switched on (§95). Client-enforced flags are honoured here; server-enforced ones are refused by the API regardless. */
export function useFeatures() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: queryKeys.features,
    queryFn: () => api.get<{ features: Record<string, boolean> }>('/features'),
    enabled: accessToken !== null,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

// ---- Chart arrangements ----------------------------------------------------

export interface ChartLayoutSummary {
  id: string;
  name: string;
  symbol: string;
  resolution: string;
  accountId: string | null;
  isDefault: boolean;
  updatedAt: string;
}

export interface ChartLayoutView extends ChartLayoutSummary {
  /** The renderer's own description. Never parsed here or on the server. */
  content: unknown;
}

/**
 * The layout to open, or `null` when this person has never saved one.
 *
 * `null` rather than an invented default: a chart the platform made up and
 * called the trader's own is a small lie noticed the first time it opens the
 * wrong instrument.
 */
export function useDefaultChartLayout(accountId: string | null) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['charts', 'default', accountId],
    queryFn: () =>
      api.get<ChartLayoutView | null>(
        accountId === null
          ? '/charts/layouts/default'
          : `/charts/layouts/default?accountId=${accountId}`,
      ),
    enabled: accessToken !== null,
    // A layout changes when this person changes it, and nobody else can.
    staleTime: Infinity,
  });
}

export function useSaveChartLayout() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      symbol: string;
      resolution: string;
      accountId: string | null;
      content: unknown;
      isDefault?: boolean;
    }) =>
      api.post<ChartLayoutSummary>('/charts/layouts', input, {
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (_row, variables) => {
      void client.invalidateQueries({ queryKey: ['charts', 'default', variables.accountId] });
    },
  });
}

/**
 * What this person has drawn on one instrument — per instrument, not per
 * layout, because a trendline drawn on gold is about gold. The content is the
 * chart's own (`lib/chart-workspace.ts` reads it); the server keeps it as is.
 */
export function useChartDrawings(symbol: string | null) {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['charts', 'drawings', symbol],
    queryFn: () =>
      api.get<{ symbol: string; content: unknown; updatedAt: string }>(
        `/charts/drawings/${encodeURIComponent(symbol ?? '')}`,
      ),
    enabled: accessToken !== null && symbol !== null,
    // Only this person changes them, from this screen, which updates the cache.
    staleTime: Infinity,
  });
}

export function useSaveChartDrawings() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { symbol: string; content: unknown }) =>
      api.post<{ symbol: string; content: unknown; updatedAt: string }>(
        `/charts/drawings/${encodeURIComponent(input.symbol)}`,
        { content: input.content },
        { idempotencyKey: crypto.randomUUID() },
      ),
    onSuccess: (saved, variables) => {
      client.setQueryData(['charts', 'drawings', variables.symbol], saved);
    },
  });
}

// ---------------------------------------------------------------------------
// Price alerts
// ---------------------------------------------------------------------------

export interface PriceAlertView {
  id: string;
  symbol: string;
  condition: 'ABOVE' | 'BELOW';
  source: 'BID' | 'ASK' | 'MID';
  price: string;
  status: 'ACTIVE' | 'TRIGGERED' | 'CANCELLED' | 'EXPIRED';
  note: string | null;
  expiresAt: string | null;
  triggeredAt: string | null;
  triggeredPrice: string | null;
  createdAt: string;
}

/**
 * A person's own alerts.
 *
 * Polled rather than pushed. An alert firing already reaches the client as a
 * notification; this list is the record of what is being watched, and a socket
 * event for it would be a second path to keep in step with the first for the
 * sake of a list nobody is staring at.
 */
export function usePriceAlerts() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['alerts'],
    queryFn: () => api.get<{ alerts: PriceAlertView[] }>('/alerts'),
    enabled: accessToken !== null,
    refetchInterval: 30_000,
  });
}

export function useCreatePriceAlert() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      symbol: string;
      condition: 'ABOVE' | 'BELOW';
      source?: 'BID' | 'ASK' | 'MID';
      /**
       * A string all the way down. A level a trader typed has to be compared as
       * they typed it; putting it through a JavaScript number on the way to a
       * NUMERIC column is how an alert set at 4600 fires at 4599.9999.
       */
      price: string;
      note?: string | null;
    }) => api.post<PriceAlertView>('/alerts', input, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
}

export function useCancelPriceAlert() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.delete<PriceAlertView>(`/alerts/${id}`, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['alerts'] });
    },
  });
}

/** One line of an account's order log: an order event, with its order named. */
export interface OrderLogRow extends OrderEventRow {
  id: string;
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  orderType: string;
}

/** The size of one page of the order log. */
export const ORDER_LOG_PAGE = 50;

/**
 * Every recorded state change of every order on the account, newest first,
 * a page at a time — the terminal's Logs tab. Paged for the ledger's reason:
 * the record only grows.
 */
export function useOrderLog(accountId: string | null) {
  const { api } = useSession();
  return useInfiniteQuery({
    queryKey: queryKeys.orderLog(accountId ?? 'none'),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<{ events: OrderLogRow[]; nextCursor?: string }>(
        `/accounts/${accountId ?? ''}/order-events`,
        {
          query: {
            limit: ORDER_LOG_PAGE,
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
      ),
    getNextPageParam: (page) => page.nextCursor,
    enabled: accountId !== null,
  });
}

/**
 * What this trader wants to be told, and how — the same settings the phone's
 * Settings screen edits (`GET /notifications/preferences`).
 */
export function useNotificationPreferences() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['notification-preferences'],
    queryFn: () => api.get<NotificationSettingsDto>('/notifications/preferences'),
    enabled: accessToken !== null,
  });
}

/** The signed-in trader's profile, as `GET /users/me` serves it. */
export interface ProfileDto {
  id: string;
  email: string;
  displayName: string;
  /** E.164, or `null`. */
  phone: string | null;
  role: string;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export function useProfile() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['profile'],
    queryFn: () => api.get<ProfileDto>('/users/me'),
    enabled: accessToken !== null,
  });
}

/** A new email-confirmation link for the signed-in person. */
export function useResendVerification() {
  const { api } = useSession();
  return useMutation({
    mutationFn: () =>
      api.post('/auth/verify-email/resend', {}, { idempotencyKey: crypto.randomUUID() }),
  });
}

/** Name and contact number. The server normalises and validates the number. */
export function useUpdateProfile() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patch: { displayName?: string; phone?: string | null }) =>
      api.patch<ProfileDto>('/users/me', patch, { idempotencyKey: crypto.randomUUID() }),
    onSuccess: (profile) => client.setQueryData(['profile'], profile),
  });
}

/**
 * Changes the switches that apply to every category — trading notices on or
 * off, sound on or off, and the volume (0–100) every client plays at.
 */
export function useUpdateNotificationSettings() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (
      patch: Partial<
        Pick<NotificationSettingsDto, 'tradingEnabled' | 'soundEnabled' | 'soundVolume'>
      >,
    ) =>
      api.patch<NotificationSettingsDto>('/notifications/preferences', patch, {
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: (settings) => client.setQueryData(['notification-preferences'], settings),
    onSettled: () => void client.invalidateQueries({ queryKey: ['notification-preferences'] }),
  });
}

/**
 * Changes one category's switches. The server refuses to mute a risk or
 * security category rather than accepting and ignoring it; the screen shows
 * the refusal and re-reads, so a switch never sits "off" while the notices
 * keep arriving.
 */
export function useUpdateNotificationCategory() {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      category: string;
      patch: Partial<Pick<NotificationPreferenceDto, 'inApp' | 'push' | 'sound' | 'email'>>;
    }) =>
      api.patch<NotificationSettingsDto>(
        `/notifications/preferences/${input.category}`,
        input.patch,
        { idempotencyKey: crypto.randomUUID() },
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: ['notification-preferences'] }),
  });
}

/** What `GET /accounts/:id/performance` returns. Figures are the server's decimal strings. */
export interface PerformanceRow {
  period: '3M' | '1Y' | 'ALL';
  from: string | null;
  to: string;
  timeZone: string;
  currency: string;
  trades: {
    total: number;
    buys: { total: number; profitable: number; losing: number };
    sells: { total: number; profitable: number; losing: number };
  };
  netPnl: string;
  grossProfit: string;
  grossLoss: string;
  averageWin: string | null;
  averageLoss: string | null;
  profitFactor: string | null;
  startingBalance: string | null;
  returnPercent: string | null;
  days: { total: number; profitable: number; losing: number };
  months: Array<{ month: string; netPnl: string; trades: number }>;
}

/** An account's trading performance over a period, computed by the server. */
export function usePerformance(accountId: string | null, period: PerformanceRow['period']) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['performance', accountId ?? 'none', period],
    queryFn: () =>
      api.get<PerformanceRow>(`/accounts/${accountId ?? ''}/performance`, { query: { period } }),
    enabled: accountId !== null,
  });
}

/** What `POST /orders/preview` answers: the server's view of an order not yet placed. */
export interface OrderPreviewRow {
  requiredMargin: string;
  estimatedCommission: string;
  accountCurrency: string;
  freeMarginAfter: string;
  marginLevelAfter: string | null;
  wouldBeAccepted: boolean;
  violations: string[];
  warnings: string[];
}

/**
 * The risk engine's answer for a market order, asked before it is placed.
 *
 * The ticket's own estimate is arithmetic on the instrument's terms; this is
 * the server evaluating every rule it would evaluate at submission — position
 * limits, exposure, margin — and returning all that fail. It does not decide
 * anything: the order is checked again, under the account lock, when it is
 * sent. `null` asks nothing (an incomplete ticket, or not a market order).
 */
export function useOrderPreview(request: Omit<OpenPositionInput, 'commandId'> | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['order-preview', request],
    queryFn: () =>
      api.post<OrderPreviewRow>('/orders/preview', request, {
        idempotencyKey: crypto.randomUUID(),
      }),
    enabled: request !== null,
    staleTime: 2_000,
    retry: false,
  });
}

export type EquityCurvePeriod = '1W' | '1M' | '3M';

/** What `GET /accounts/:id/equity-curve` answers. */
export interface EquityCurveRow {
  period: EquityCurvePeriod;
  currency: string;
  from: string;
  to: string;
  timeZone: string;
  points: Array<{ day: string; balance: string; equity: string; lowEquity: string }>;
  peakEquity: string | null;
  maxDrawdown: string;
  maxDrawdownPercent: string | null;
}

/**
 * An account's balance and equity by trading day, from the platform's own
 * snapshots, with its worst drawdown. Days nothing was recorded are absent.
 */
export function useEquityCurve(accountId: string | null, period: EquityCurvePeriod) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['equity-curve', accountId ?? 'none', period],
    queryFn: () =>
      api.get<EquityCurveRow>(`/accounts/${accountId ?? ''}/equity-curve`, { query: { period } }),
    enabled: accountId !== null,
    staleTime: 60_000,
  });
}

export interface TwoFactorStatusRow {
  enabled: boolean;
  enabledAt: string | null;
  pending: boolean;
  recoveryCodesRemaining: number;
}

/** Whether the signed-in person has two-factor authentication on. */
export function useTwoFactorStatus() {
  const { api, accessToken } = useSession();
  return useQuery({
    queryKey: ['two-factor'],
    queryFn: () => api.get<TwoFactorStatusRow>('/auth/2fa'),
    enabled: accessToken !== null,
  });
}
