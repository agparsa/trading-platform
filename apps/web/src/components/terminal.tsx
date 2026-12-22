'use client';

import { useSoundSync } from '@/lib/use-sound-sync';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@tp/ui';
import { useSession } from '@/lib/session';
import { useSocket } from '@/lib/use-socket';
import { useRealtime } from '@/lib/realtime-store';
import {
  invalidateTradingState,
  type AccountSummary,
  useAccounts,
  useAccountState,
  useDefaultChartLayout,
  useSaveChartLayout,
  usePendingOrders,
  usePositions,
  useSymbols,
} from '@/lib/queries';
import { ShortcutAction, isTradingAction } from '@/lib/shortcuts';
import { useStoredFlag } from '@/lib/use-stored-flag';
import { useTradingPreferences } from '@/lib/use-trading-preferences';
import { useTradingShortcuts } from '@/lib/use-trading-shortcuts';
import { AccountSummaryCard } from './account-summary';
import { AccountTypeBadge } from './account-type-badge';
import { Wordmark } from './brand';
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
import { TerminalRail } from './shell/terminal-rail';
import { ShortcutHelp } from './shortcut-help';
import { Toasts } from './toasts';
import { InstrumentHeader } from './instrument-header';
import { InstrumentIcon } from './instrument-icon';
import { Panel, Tabs } from './primitives';
import { Watchlist } from './watchlist';
import { PhoneTerminal } from './phone-terminal';
import { PHONE_QUERY, useMediaQuery } from '@/lib/use-media-query';
import { useBrandName } from '@/lib/branding';
import { useT } from '@/lib/use-locale';
import { readWorkspace, writeWorkspace, type ChartWorkspace } from '@/lib/chart-workspace';

type BottomTab = 'open' | 'pending' | 'alerts' | 'finance' | 'logs' | HistoryTab;

/** The instrument the address names, if it names one: a code, and nothing else. */
function linkedSymbol(): string | null {
  const code = new URLSearchParams(window.location.search).get('symbol');
  return code !== null && /^[A-Z0-9.]{3,16}$/.test(code) ? code : null;
}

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
  /** The activity panel folded to its tab strip, for a taller chart. */
  const [activityFolded, setActivityFolded] = useStoredFlag(ACTIVITY_FOLDED_KEY);
  /** Chart type, studies and price scale: the layout's `content`. */
  const [workspace, setWorkspace] = useState<ChartWorkspace>(() => readWorkspace(null));

  useEffect(() => {
    if (restored.current) return;
    const layout = savedLayout.data;
    if (savedLayout.isPending || layout === undefined) return;
    restored.current = true;
    if (layout === null) return;
    setResolution(layout.resolution);
    // A link that names an instrument (`/terminal?symbol=XAUUSD`) is a choice
    // made just now; the layout is what was chosen last time.
    if (linkedSymbol() === null) setSelectedSymbol(layout.symbol);
    setWorkspace(readWorkspace(layout.content));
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
        // The chart's own arrangement — type, studies, scale. Drawings are
        // saved per instrument, apart from the layout (see ChartPanel).
        content: writeWorkspace(workspace),
        isDefault: true,
      });
    }, 2_000);
    return () => clearTimeout(timer);
    /**
     * `saveLayout` is deliberately not a dependency. It is a new object on
     * every render, so listing it would re-arm the timer each time and the
     * save would never fire.
     */
  }, [selectedSymbol, resolution, accountId, workspace, saveLayout.mutate]);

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

  const onShortcut = useCallback(
    (action: ShortcutAction) => {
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
        // A question asked inside a folded panel is a question nobody sees.
        setActivityFolded(false);
      }
      setShortcut({ action, at: Date.now() });
    },
    [setActivityFolded],
  );
  useTradingShortcuts(preferences, onShortcut);
  /**
   * A keystroke nobody took expires after a frame.
   *
   * Panels take a shortcut in their effects, which run before this one, so by
   * the next frame every panel that wanted it has had it. One that nobody
   * wanted used to wait for whatever came next: an Escape pressed with nothing
   * open stayed pending, and dismissed the next close confirmation the moment
   * it appeared — a question answered before it was asked.
   */
  useEffect(() => {
    if (shortcut === null) return;
    const frame = requestAnimationFrame(() =>
      setShortcut((current) => (current?.at === shortcut.at ? null : current)),
    );
    return () => cancelAnimationFrame(frame);
  }, [shortcut]);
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
    const linked = linkedSymbol();
    const choice =
      tradeableSymbols.find((symbol) => symbol.code === linked) ??
      tradeableSymbols.find((symbol) => symbol.sessionOpen) ??
      tradeableSymbols[0];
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

  /** Panes sit flush, separated by hairline seams, as a trading platform's do. */
  const pane = 'rounded-none border-0';

  return (
    <div className="flex h-screen overflow-hidden bg-terminal-bg">
      <TerminalRail
        showAdmin={user !== null && user.role !== 'USER'}
        onHelp={() => setHelpOpen(true)}
        onSignOut={() => void signOut()}
        {...(user?.email === undefined ? {} : { signOutTitle: user.email })}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-terminal-border bg-terminal-surface px-4">
          <Wordmark name={brandName} className="text-lg" />
          <span aria-hidden className="h-6 w-px bg-terminal-border" />
          <AccountSwitch account={account} />
          <ConnectionBadge />
          <span className="flex-1" />
          <NotificationBell />
          {/*
          Both panels have pages of their own, at /settings and /security. They
          stay here because both answer questions a trader asks *while* watching
          a position — arming one-click, or ending a session they do not
          recognise — and navigating away from open risk to do either is the
          wrong shape for the question.
        */}
          <TradingSettings
            preferences={preferences}
            onChange={updatePreferences}
            oneClickAllowed={oneClickAllowed}
          />
          <SecuritySettings />
          <UserChip email={user?.email ?? ''} />
        </header>

        <TerminalGrid
          folded={activityFolded}
          onUnfold={() => setActivityFolded(false)}
          watchlist={
            <Panel title={t('terminal.watchlist')} className={pane}>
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
          }
          chart={
            <section className="flex h-full min-h-0 flex-col bg-terminal-surface">
              <InstrumentHeader symbol={activeSymbol} account={account} />
              <div className="min-h-0 flex-1">
                <ChartPanel
                  symbol={activeSymbol}
                  resolution={resolution}
                  onResolutionChange={setResolution}
                  positions={positions}
                  pendingOrders={pending}
                  accountId={accountId}
                  currency={currency}
                  workspace={workspace}
                  onWorkspaceChange={setWorkspace}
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
              </div>
            </section>
          }
          order={
            <Panel
              title={t('terminal.order')}
              className={pane}
              actions={
                activeSymbol === undefined ? null : (
                  <span className="flex items-center gap-1.5 text-caption font-semibold text-terminal-text">
                    <InstrumentIcon code={activeSymbol.code} size={16} />
                    {activeSymbol.code}
                  </span>
                )
              }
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
          }
          summary={<AccountSummaryCard accountId={accountId} account={account} />}
          activity={
            <section
              className="flex h-full min-h-0 flex-col bg-terminal-surface"
              aria-label={t('terminal.activity')}
            >
              <div className="flex h-11 shrink-0 items-stretch gap-3 border-b border-terminal-border ps-1">
                <div className="min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
                  <Tabs<BottomTab>
                    variant="bar"
                    active={bottomTab}
                    onChange={(tab) => {
                      setBottomTab(tab);
                      setActivityFolded(false);
                    }}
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
                </div>
                <button
                  type="button"
                  aria-expanded={!activityFolded}
                  aria-label={activityFolded ? t('terminal.unfold') : t('terminal.fold')}
                  title={activityFolded ? t('terminal.unfold') : t('terminal.fold')}
                  onClick={() => setActivityFolded(!activityFolded)}
                  className="tp-ctl-sm tp-ctl-icon me-2 self-center text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text"
                  data-testid="activity-fold"
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    className={cn(
                      'h-4 w-4 transition-transform duration-200',
                      activityFolded && 'rotate-180',
                    )}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m4 6 4 4 4-4" />
                  </svg>
                </button>
              </div>
              <div className={cn('min-h-0 flex-1 overflow-auto', activityFolded && 'hidden')}>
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
                  <AlertsPanel
                    symbols={tradeableSymbols}
                    activeSymbol={activeSymbol?.code ?? null}
                  />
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
              </div>
            </section>
          }
        />
      </div>

      {helpOpen ? (
        <ShortcutHelp preferences={preferences} onClose={() => setHelpOpen(false)} />
      ) : null}

      <Toasts placement="dock" />
    </div>
  );
}

const ACTIVITY_HEIGHT_KEY = 'tp:terminal:activity-height';
const ACTIVITY_FOLDED_KEY = 'tp:terminal:activity-folded';

/**
 * The desk's panes: the watchlist on the left, the chart in the middle, the
 * activity panel under both, and the order column down the whole right side —
 * the ticket, then the account it would spend from.
 *
 * The order column runs the full height because the ticket is the one pane
 * that must never be cut: sharing its column with the activity panel hid the
 * stop, the target and the cost of the order on a laptop screen.
 *
 * The seam above the activity panel is a handle: drag it, or focus it and use
 * the arrow keys, to give the chart or the table more room. The height is
 * kept per browser, and so is folding the panel down to its tabs.
 */
function TerminalGrid({
  watchlist,
  chart,
  order,
  summary,
  activity,
  folded,
  onUnfold,
}: {
  watchlist: React.ReactNode;
  chart: React.ReactNode;
  order: React.ReactNode;
  /** The account's figures, at the foot of the order column. */
  summary: React.ReactNode;
  activity: React.ReactNode;
  folded: boolean;
  onUnfold: () => void;
}) {
  const t = useT();
  const main = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(ACTIVITY_HEIGHT_KEY));
      if (Number.isFinite(saved) && saved >= MIN_ACTIVITY) setHeight(saved);
    } catch {
      // Storage refused: the default height it is.
    }
  }, []);
  const clamp = useCallback((value: number) => {
    const room = main.current?.clientHeight ?? 800;
    return Math.round(Math.min(Math.max(value, MIN_ACTIVITY), Math.max(MIN_ACTIVITY, room - 320)));
  }, []);
  const keep = useCallback((value: number) => {
    setHeight(value);
    try {
      window.localStorage.setItem(ACTIVITY_HEIGHT_KEY, String(value));
    } catch {
      // Not kept; the session still has it.
    }
  }, []);

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const box = main.current?.getBoundingClientRect();
    if (box === undefined) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    onUnfold();
    const move = (moved: PointerEvent) => keep(clamp(box.bottom - moved.clientY));
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  const current = height ?? null;
  /** The main area's height, so the handle can say where it is as a share of it. */
  const [room, setRoom] = useState(800);
  useEffect(() => {
    const element = main.current;
    if (element === null) return;
    const measure = () => setRoom(element.clientHeight || 800);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const share = Math.round(((folded ? FOLDED_ACTIVITY : (current ?? room * 0.34)) / room) * 100);
  /** Published for what floats above the activity panel: the toasts. */
  const activityHeight = folded
    ? FOLDED_ACTIVITY
    : Math.round(current ?? Math.max(room * 0.34, 192));
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--tp-activity-h', `${activityHeight}px`);
    return () => {
      root.style.removeProperty('--tp-activity-h');
    };
  }, [activityHeight]);
  return (
    <main
      ref={main}
      className="grid min-h-0 flex-1 grid-cols-[264px_minmax(0,1fr)_288px] gap-px overflow-hidden bg-terminal-border xl:grid-cols-[296px_minmax(0,1fr)_312px] 2xl:grid-cols-[336px_minmax(0,1fr)_340px]"
      style={{
        gridTemplateRows: folded
          ? `minmax(0, 1fr) ${FOLDED_ACTIVITY}px`
          : current === null
            ? 'minmax(0, 1fr) minmax(12rem, 34%)'
            : `minmax(0, 1fr) ${current}px`,
      }}
    >
      <div className="flex min-h-0 flex-col bg-terminal-surface">{watchlist}</div>
      <div className="min-h-0 overflow-hidden">{chart}</div>
      <div className="row-span-2 flex min-h-0 flex-col bg-terminal-surface">
        <div className="flex min-h-0 flex-1 flex-col">{order}</div>
        {summary}
      </div>
      <div className="relative col-span-2 min-h-0">
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={t('terminal.resize')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={share}
          aria-valuetext={`${share}%`}
          tabIndex={0}
          onPointerDown={startDrag}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            onUnfold();
            const now = current ?? (main.current?.clientHeight ?? 800) * 0.34;
            keep(clamp(now + (event.key === 'ArrowUp' ? 24 : -24)));
          }}
          className="group absolute inset-x-0 -top-1 z-20 flex h-2 cursor-row-resize items-center justify-center focus:outline-none"
        >
          <span className="h-0.5 w-12 rounded-full bg-transparent transition-colors group-hover:bg-terminal-accent group-focus-visible:bg-terminal-accent" />
        </div>
        {activity}
      </div>
    </main>
  );
}

/** The activity panel never shrinks below a header and three rows. */
const MIN_ACTIVITY = 168;
/** Folded, it is its tab strip and nothing more. */
const FOLDED_ACTIVITY = 44;

/** The signed-in person, as a monogram; the address on hover. */
function UserChip({ email }: { email: string }) {
  if (email === '') return null;
  return (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-terminal-accent/10 text-caption font-bold uppercase text-terminal-accent"
      title={email}
      aria-label={email}
      role="img"
    >
      {email.slice(0, 1)}
    </span>
  );
}

/**
 * The account in the top bar: demo or live, and its number, with a selector
 * when there is more than one account. Its figures are at the foot of the
 * order column, always in view, so they are not repeated here. A dropdown with one option suggests a
 * choice that does not exist, so one account is a label.
 */
function AccountSwitch({ account }: { account: AccountSummary | undefined }) {
  const t = useT();
  const { selectAccount } = useSession();
  const accounts = useAccounts().data ?? [];
  return (
    <span className="flex h-9 items-center gap-2.5 rounded-lg border border-terminal-border bg-terminal-raised px-2.5">
      <AccountTypeBadge type={account?.type} />
      {accounts.length > 1 ? (
        <select
          className="tp-ctl-sm numeric bg-transparent ps-0 font-semibold text-terminal-text outline-none"
          value={account?.id ?? ''}
          onChange={(event) => selectAccount(event.target.value)}
          aria-label={t('account.account')}
        >
          {accounts.map((one) => (
            <option key={one.id} value={one.id}>
              #{one.number} {one.currency}
            </option>
          ))}
        </select>
      ) : (
        <span className="numeric text-caption font-semibold text-terminal-text">
          {account === undefined ? '—' : `#${account.number}`}
        </span>
      )}
    </span>
  );
}
