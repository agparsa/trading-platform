'use client';

import { useSoundSync } from '@/lib/use-sound-sync';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { useSocket } from '@/lib/use-socket';
import { useRealtime } from '@/lib/realtime-store';
import {
  invalidateTradingState,
  useAccounts,
  useAccountState,
  useDefaultChartLayout,
  useSaveChartLayout,
  usePendingOrders,
  usePositions,
  useSymbols,
} from '@/lib/queries';
import { ShortcutAction, isTradingAction } from '@/lib/shortcuts';
import { useTradingPreferences } from '@/lib/use-trading-preferences';
import { useTradingShortcuts } from '@/lib/use-trading-shortcuts';
import { AccountHeader } from './account-header';
import { Logo, Wordmark } from './brand';
import { ChartPanel } from './chart-panel';
import { QuickTradeBox } from './quick-trade-box';
import { ConnectionBadge } from './connection-badge';
import { HistoryPanel, type HistoryTab } from './history-panel';
import { PendingPanel } from './pending-panel';
import { OrderTicket } from './order-ticket';
import { PositionsPanel } from './positions-panel';
import { AlertsPanel } from './alerts-panel';
import { FinancePanel } from './finance-panel';
import { LogsPanel } from './logs-panel';
import { TradingSettings } from './trading-settings';
import { SecuritySettings } from './security-settings';
import { NotificationBell } from './notification-bell';
import { Nav } from './shell/nav';
import { TRADER_SECTIONS } from './shell/sections';
import { ShortcutHelp } from './shortcut-help';
import { Toasts } from './toasts';
import { Button, Panel, Tabs } from './primitives';
import { Watchlist } from './watchlist';
import { PhoneTerminal } from './phone-terminal';
import { PHONE_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { useBrandName } from '@/lib/branding';
import { useT } from '@/lib/use-locale';

type BottomTab = 'open' | 'pending' | 'alerts' | 'finance' | 'logs' | HistoryTab;

/**
 * The trading terminal.
 *
 * State is split four ways, deliberately:
 *
 *  - server state (positions, orders, trades, account) lives in React Query and
 *    is only ever what the API returned;
 *  - realtime state (quotes, P&L, bars) lives in the zustand store and is only
 *    ever what the socket delivered;
 *  - UI state (selected symbol, active tab) lives here;
 *  - form state lives in the ticket and the position editor.
 *
 * Nothing crosses those lines. The socket never writes a position into the
 * table, and the table never invents a price.
 */
export function Terminal() {
  const { user, accountId, signOut, accessToken } = useSession();
  const t = useT();
  const brandName = useBrandName();
  const queryClient = useQueryClient();

  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [resolution, setResolution] = useState('1');
  /**
   * The chart the trader last had open, restored once.
   *
   * The instrument and the timeframe were client state until now, so a reload
   * put everybody back on the first instrument at one minute — which is a
   * small thing that makes a terminal feel like it is not theirs. The saved
   * layout is the server's answer to "what was I looking at"; `restored`
   * guards it so a later save cannot yank the screen back mid-session.
   */
  const savedLayout = useDefaultChartLayout(accountId);
  const saveLayout = useSaveChartLayout();
  const restored = useRef(false);
  const [bottomTab, setBottomTab] = useState<BottomTab>('open');

  useEffect(() => {
    if (restored.current) return;
    const layout = savedLayout.data;
    if (savedLayout.isPending || layout === undefined) return;
    restored.current = true;
    if (layout === null) return;
    setResolution(layout.resolution);
    setSelectedSymbol(layout.symbol);
  }, [savedLayout.data, savedLayout.isPending]);

  /**
   * And saved back, after the trader has stopped fiddling.
   *
   * Debounced because clicking along a row of timeframes would otherwise be a
   * write per click, and none of the intermediate ones is what they meant. Two
   * seconds is long enough to be past a decision and short enough that closing
   * the tab keeps it.
   *
   * Only after the restore has run: saving before it would overwrite the
   * layout with the default state on every page load, which is the failure
   * that turns "remembered" into "reset".
   */
  useEffect(() => {
    if (!restored.current || selectedSymbol === null) return;
    const timer = setTimeout(() => {
      saveLayout.mutate({
        name: 'Last used',
        symbol: selectedSymbol,
        resolution,
        accountId,
        // The arrangement itself is the renderer's, and this renderer has none
        // to give yet — see docs/uiux.md. The columns are what is restored.
        content: {},
        isDefault: true,
      });
    }, 2_000);
    return () => clearTimeout(timer);
    /**
     * `saveLayout` is deliberately not a dependency. It is a new object on
     * every render, so listing it would re-arm the timer each time and the
     * save would never fire.
     */
  }, [selectedSymbol, resolution, accountId, saveLayout.mutate]);

  const symbols = useSymbols();
  const accounts = useAccounts();
  const openPositions = usePositions(accountId, false);
  const pendingOrders = usePendingOrders(accountId);
  const accountState = useAccountState(accountId);

  const gapDetected = useRealtime((state) => state.gapDetected);
  const { preferences, update: updatePreferences, oneClickAllowed } = useTradingPreferences();
  /**
   * A keystroke asks the ticket to act rather than acting itself.
   *
   * The ticket already owns volume, side, protective levels and the validation
   * that decides whether an order is worth sending. Routing a shortcut around
   * it would create a second way to place an order, with a second set of rules
   * to keep in step — which is exactly how the two drift apart.
   */
  const [shortcut, setShortcut] = useState<{ action: ShortcutAction; at: number } | null>(null);
  /** A market order staged from the watchlist, for the ticket to confirm. */
  const [staged, setStaged] = useState<{
    side: 'BUY' | 'SELL';
    at: number;
    volume?: string;
    stopLoss?: string | null;
    takeProfit?: string | null;
  } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const onShortcut = useCallback((action: ShortcutAction) => {
    /**
     * The three navigation keys are handled here and never reach a panel.
     *
     * `?` opens the card. `Escape` closes whatever is open — and is deliberately
     * *also* forwarded, so a panel with a confirmation showing can dismiss it.
     * `Enter` is forwarded and nothing more: it confirms something already on
     * screen and originates no order, because Enter is the most reflexively
     * pressed key there is.
     */
    if (action === ShortcutAction.HELP) {
      setHelpOpen(true);
      return;
    }
    if (action === ShortcutAction.CANCEL) {
      setHelpOpen(false);
    }

    /**
     * A close shortcut brings the positions up first.
     *
     * The panel that handles it is only mounted on its own tab, so without this
     * the key would do nothing at all while the trader happened to be looking at
     * pending orders — and a close shortcut that silently does nothing depending
     * on which tab is showing is worse than one that does not exist. Showing
     * them what they are about to act on is the better answer anyway.
     */
    if (
      isTradingAction(action) &&
      action !== ShortcutAction.BUY &&
      action !== ShortcutAction.SELL
    ) {
      setBottomTab('open');
    }
    setShortcut({ action, at: Date.now() });
  }, []);
  useTradingShortcuts(preferences, onShortcut);
  // Stable, so the ticket's effect does not re-run on every terminal render.
  const clearStaged = useCallback(() => setStaged(null), []);

  const account = useMemo(
    () => (accounts.data ?? []).find((row) => row.id === accountId),
    [accounts.data, accountId],
  );
  const tradeableSymbols = useMemo(
    () => (symbols.data ?? []).filter((symbol) => symbol.enabled),
    [symbols.data],
  );
  const activeSymbol = useMemo(
    () => tradeableSymbols.find((symbol) => symbol.code === selectedSymbol),
    [tradeableSymbols, selectedSymbol],
  );

  /**
   * Pick something to look at as soon as the instrument list arrives — and pick
   * one that is actually trading.
   *
   * This used to take the first instrument in the list, which is alphabetical.
   * At a weekend that is AUDUSD, and every market except crypto is shut: the
   * trader's first sight of the platform was an empty chart, a price of "—", and
   * an order ticket refusing to send. Nothing was broken and everything looked
   * broken, for two days out of every seven.
   *
   * Falling back to the first instrument when nothing is open is deliberate. If
   * the whole market is shut there is no better choice, and showing an empty
   * selector would be worse than showing a closed instrument honestly labelled.
   */
  useEffect(() => {
    if (selectedSymbol !== null) return;
    const choice = tradeableSymbols.find((symbol) => symbol.sessionOpen) ?? tradeableSymbols[0];
    if (choice !== undefined) setSelectedSymbol(choice.code);
  }, [selectedSymbol, tradeableSymbols]);

  const resnapshot = useCallback(() => {
    if (accountId !== null) invalidateTradingState(queryClient, accountId);
  }, [accountId, queryClient]);

  useSocket(accessToken, resnapshot, selectedSymbol, resolution);
  useSoundSync();

  /**
   * A sequence gap means frames were dropped, so anything derived from the
   * stream may be stale in a way the trader cannot see. Refetching everything is
   * the only honest response — guessing at what was missed would be worse than
   * the gap.
   */
  useEffect(() => {
    if (!gapDetected) return;
    resnapshot();
    useRealtime.getState().clearGap();
  }, [gapDetected, resnapshot]);

  const positions = openPositions.data ?? [];
  const pending = pendingOrders.data ?? [];
  const currency = account?.currency ?? 'USD';
  const phone = useMediaQuery(PHONE_QUERY);

  if (phone) {
    return (
      <>
        <PhoneTerminal
          symbols={tradeableSymbols}
          activeSymbol={activeSymbol}
          onSelectSymbol={setSelectedSymbol}
          resolution={resolution}
          onResolutionChange={setResolution}
          positions={positions}
          pending={pending}
          account={account}
          accountId={accountId}
          currency={currency}
          snapshot={accountState.data}
          preferences={preferences}
          oneClickAllowed={oneClickAllowed}
          onPreferencesChange={updatePreferences}
          staged={staged}
          onStage={setStaged}
          onStagedHandled={clearStaged}
          onSignOut={() => void signOut()}
        />
        <Toasts placement="top" />
      </>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-terminal-bg">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-y-2 border-b border-terminal-border px-4 py-2">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2">
            <Logo size={24} />
            <Wordmark name={brandName} className="text-base" />
          </span>
          <ConnectionBadge />
          {/*
            The same sections every other page's header lists, from the same
            list. The terminal is where a trader spends the session; a screen
            they could reach only by leaving it first was, in effect, hidden.
          */}
          <Nav items={TRADER_SECTIONS} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {/* The watchlist is a desktop panel; on a narrow screen this is how a
              trader changes instrument. */}
          <select
            className="numeric rounded border border-terminal-border bg-terminal-bg px-2 py-1 text-caption text-terminal-text lg:hidden"
            value={selectedSymbol ?? ''}
            onChange={(event) => setSelectedSymbol(event.target.value)}
            aria-label={t('terminal.instrument')}
          >
            {tradeableSymbols.map((symbol) => (
              <option key={symbol.code} value={symbol.code}>
                {symbol.code}
              </option>
            ))}
          </select>
          <NotificationBell />
          <TradingSettings
            preferences={preferences}
            onChange={updatePreferences}
            oneClickAllowed={oneClickAllowed}
          />
          <SecuritySettings />
          {/*
            The same two panels have pages of their own now, at /settings and
            /security. They stay here because both answer questions a trader asks
            *while* watching a position — arming one-click, or ending a session
            they do not recognise — and navigating away from open risk to do
            either is the wrong shape for the question.
          */}
          {/*
            Shown to roles that have something to do there. It is a shortcut,
            not a gate — the server decides on every request, and a trader who
            types the URL sees a console that refuses each panel in turn.
          */}
          {user !== null && user.role !== 'USER' ? (
            <Link
              href="/admin"
              className="text-caption text-terminal-muted transition-colors hover:text-terminal-text"
            >
              {t('shell.administration')}
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            title={t('terminal.shortcuts')}
            aria-label={t('terminal.shortcuts')}
            className="rounded border border-terminal-border px-1.5 py-0.5 text-label leading-none text-terminal-muted transition-colors hover:text-terminal-text"
          >
            ?
          </button>
          <Link
            href="/status"
            className="text-caption text-terminal-muted transition-colors hover:text-terminal-text"
          >
            {t('terminal.buildStatus')}
          </Link>
          {/* The address only where there is room for it beside everything else:
              at a laptop width it pushed the whole cluster onto a second row. */}
          <span className="hidden text-caption text-terminal-muted 2xl:inline">
            {user?.email ?? ''}
          </span>
          <Button variant="ghost" onClick={() => void signOut()} title={user?.email ?? undefined}>
            {t('shell.signOut')}
          </Button>
        </div>
      </header>

      <div className="shrink-0 border-b border-terminal-border bg-terminal-surface">
        <AccountHeader
          accountId={accountId}
          account={account}
          openPositions={openPositions.data?.length}
          openOrders={pendingOrders.data?.length}
        />
      </div>

      {/*
        Below `lg` the three columns become one, and one screen height cannot
        hold a chart, a table and an order ticket at a usable size. So the layout
        scrolls there and each panel keeps a workable minimum, instead of
        squeezing all three into the viewport and making every one of them
        useless. Above `lg` nothing scrolls: a trading screen that moves under
        the cursor is a screen you can misclick.

        The order is deliberately different too. On a phone the chart comes
        first, the ticket second and the watchlist last — the watchlist is how
        you browse, and browsing is not what you opened the terminal on a phone
        to do.
      */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto p-2 lg:grid-cols-[280px_minmax(0,1fr)_270px] lg:overflow-hidden xl:grid-cols-[310px_minmax(0,1fr)_280px] 2xl:grid-cols-[400px_minmax(0,1fr)_300px]">
        <Panel
          title={t('terminal.watchlist')}
          className="order-3 max-h-80 lg:order-none lg:max-h-none"
        >
          <Watchlist
            symbols={tradeableSymbols}
            selected={selectedSymbol}
            onSelect={setSelectedSymbol}
            defaultVolume={preferences.defaultVolume}
            onTrade={(code, side, volume) => {
              setSelectedSymbol(code);
              setStaged({ side, at: Date.now(), ...(volume === undefined ? {} : { volume }) });
            }}
          />
        </Panel>

        <div className="order-1 flex min-h-[32rem] flex-col gap-2 lg:order-none lg:min-h-0">
          <Panel className="min-h-[240px] flex-[3]" bodyClassName="overflow-hidden">
            <ChartPanel
              symbol={activeSymbol}
              resolution={resolution}
              onResolutionChange={setResolution}
              positions={positions}
              pendingOrders={pending}
              accountId={accountId}
              currency={currency}
              overlay={
                activeSymbol === undefined ? null : (
                  <QuickTradeBox
                    key={activeSymbol.code}
                    symbol={activeSymbol}
                    account={account}
                    accountId={accountId}
                    preferences={preferences}
                    oneClickAllowed={oneClickAllowed}
                    onPreferencesChange={updatePreferences}
                    onStage={(side, volume, levels) =>
                      setStaged({ side, at: Date.now(), volume, ...levels })
                    }
                  />
                )
              }
            />
          </Panel>

          <Panel
            className="min-h-[180px] flex-[2]"
            title={t('terminal.activity')}
            actions={
              <Tabs<BottomTab>
                active={bottomTab}
                onChange={setBottomTab}
                tabs={[
                  {
                    id: 'open',
                    label: 'Positions',
                    labelKey: 'tab.positions',
                    count: positions.length,
                  },
                  {
                    id: 'pending',
                    label: 'Pending',
                    labelKey: 'tab.pending',
                    count: pending.length,
                  },
                  { id: 'today', label: 'Today', labelKey: 'tab.today' },
                  { id: 'trades', label: 'Trades', labelKey: 'tab.trades' },
                  { id: 'closed', label: 'Closed', labelKey: 'tab.closed' },
                  { id: 'orders', label: 'Orders', labelKey: 'tab.orders' },
                  { id: 'alerts', label: 'Alerts', labelKey: 'tab.alerts' },
                  { id: 'finance', label: 'Finance', labelKey: 'tab.finance' },
                  { id: 'logs', label: 'Logs', labelKey: 'tab.logs' },
                ]}
              />
            }
          >
            {bottomTab === 'logs' ? (
              /*
               * Every order's events on the account, in one list. Orders shows
               * one trail at a time; this is the whole account's.
               */
              <LogsPanel accountId={accountId} />
            ) : bottomTab === 'finance' ? (
              /*
               * The balance's own history. Trades and Closed show what the
               * positions did; this shows what reached the balance — and
               * deposits, transfers, fees and adjustments, which no position
               * explains.
               */
              <FinancePanel accountId={accountId} />
            ) : bottomTab === 'alerts' ? (
              /*
               * A tab of its own, next to pending orders rather than inside
               * them. They look alike on screen and are not alike at all: a
               * pending order *does* something when the price gets there, an
               * alert only says so. One list would invite a trader to read a
               * line as an instruction they had given.
               */
              <AlertsPanel symbols={tradeableSymbols} activeSymbol={activeSymbol?.code ?? null} />
            ) : bottomTab === 'pending' ? (
              <PendingPanel orders={pending} symbols={tradeableSymbols} accountId={accountId} />
            ) : bottomTab === 'open' ? (
              <PositionsPanel
                positions={positions}
                symbols={tradeableSymbols}
                accountId={accountId}
                currency={currency}
                snapshot={accountState.data}
                preferences={preferences}
                shortcut={shortcut}
                onShortcutHandled={() => setShortcut(null)}
              />
            ) : (
              <HistoryPanel
                tab={bottomTab}
                accountId={accountId}
                symbols={tradeableSymbols}
                currency={currency}
              />
            )}
          </Panel>
        </div>

        <Panel
          title={t('terminal.order')}
          className="order-2 min-h-[22rem] lg:order-none lg:min-h-0"
        >
          <OrderTicket
            symbol={activeSymbol}
            account={account}
            accountId={accountId}
            preferences={preferences}
            shortcut={shortcut}
            onShortcutHandled={() => setShortcut(null)}
            staged={staged}
            onStagedHandled={clearStaged}
          />
        </Panel>
      </main>

      {helpOpen ? (
        <ShortcutHelp preferences={preferences} onClose={() => setHelpOpen(false)} />
      ) : null}

      <Toasts />
    </div>
  );
}
