import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { AccountTypeBadge } from '../../components/account-type';
import { Entrance } from '../../components/motion';
import { PnlText } from '../../components/pnl-text';
import { Empty, ErrorNote, Screen } from '../../components/ui';
import { useAccounts } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { groupDigits } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { applyAccount } from '../../lib/live-book';
import { marginGauge, type MarginZone } from '../../lib/margin-gauge';
import { MESSAGES, type MessageKey, type Translate } from '../../lib/messages';
import { useSession } from '../../lib/session';
import { formatSigned, signColor, theme, themedStyles } from '../../lib/theme';

interface AccountSummary {
  id: string;
  number: string;
  type: string;
  status: string;
  currency: string;
  balance: string;
  leverage: number;
  createdAt: string;
}

/** The live figures, which are a different endpoint from the account itself. */
interface AccountState {
  accountId: string;
  currency: string;
  balance: string;
  equity: string;
  usedMargin: string;
  freeMargin: string;
  marginLevel: string | null;
  floatingPnl: string;
  /**
   * Closed-trade P&L since the trading day began, and in total. The REST
   * snapshot always carries them; `pnpm smoke:contracts` checks the real
   * answer against this type.
   */
  realizedPnlToday: string;
  realizedPnlTotal: string;
  realizedSince: number;
  updatedAt: number;
}

interface AccountSettings {
  marginCallLevelPercent: string;
  stopOutLevelPercent: string;
  maxPositionVolume: string | null;
  maxOpenPositions: number | null;
}

interface LedgerEntry {
  id: string;
  type: string;
  amount: string;
  balanceAfter: string;
  currency: string;
  description: string | null;
  createdAt: string;
}

const RECENT = 6;

/**
 * The account: what it is, what it is worth now, how close it is to a margin
 * call, and what last moved its balance.
 *
 * It describes the account every other screen acts on (`useAccounts`), and
 * lists the others below to switch to. Every figure is fetched — §46.21 forbids
 * placeholders on a screen a trader acts on — and the live frames from the
 * socket are laid over the snapshot as they arrive (`live-book.ts`).
 */
export default function AccountScreen(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const live = useLiveBook();
  const { accounts: chosen, selected, select } = useAccounts();
  const [accounts, setAccounts] = useState<AccountSummary[] | null>(null);
  const [state, setState] = useState<AccountState | undefined>(undefined);
  const [settings, setSettings] = useState<AccountSettings | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const id = selected?.id ?? null;

  const load = useCallback(async () => {
    try {
      const list = await api.get<AccountSummary[]>('/accounts');
      setAccounts(list);
      const current = list.find((account) => account.id === id) ?? list[0];
      if (current === undefined) return;
      // Each part on its own: a ledger that fails to load must not blank the
      // equity above it.
      const [marked, limits, recent] = await Promise.allSettled([
        api.get<AccountState>(`/accounts/${current.id}/state`),
        api.get<AccountSettings>(`/accounts/${current.id}/settings`),
        api.get<{ entries: LedgerEntry[] }>(`/accounts/${current.id}/ledger?limit=${RECENT}`),
      ]);
      if (marked.status === 'fulfilled') setState(marked.value);
      if (limits.status === 'fulfilled') setSettings(limits.value);
      if (recent.status === 'fulfilled') setLedger(recent.value.entries);
      setError(marked.status === 'fulfilled' ? null : t('account.refreshFailed'));
    } catch {
      // The previous figures stay: known numbers and a warning beat nothing.
      setError(t('account.refreshFailed'));
    }
  }, [api, id, t]);

  useEffect(() => {
    void load();
  }, [load, live.versions.account]);

  const account = accounts?.find((row) => row.id === id) ?? accounts?.[0];
  const figures =
    account === undefined || state?.accountId !== account.id
      ? undefined
      : applyAccount(state, live.accounts[account.id]);
  const currency = account?.currency ?? '';

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={theme.colors.textMuted}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        {error === null ? null : <ErrorNote message={error} />}
        {accounts === null ? (
          <Empty message={t('common.loading')} />
        ) : account === undefined ? (
          <Empty message={t('account.none')} />
        ) : (
          <>
            <Entrance>
              <View
                style={[
                  styles.hero,
                  {
                    borderColor:
                      account.type === 'LIVE' ? theme.colors.positive : theme.colors.warning,
                  },
                ]}
              >
                <View style={styles.heroHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.heroNumber}>#{account.number}</Text>
                    <Text style={styles.heroSub}>
                      {account.currency} · 1:{account.leverage}
                    </Text>
                  </View>
                  <View style={styles.heroBadges}>
                    <AccountTypeBadge type={account.type} />
                    <StatusPill status={account.status} t={t} />
                  </View>
                </View>
                <Text style={styles.label}>{t('account.equity')}</Text>
                <Text style={styles.equity} numberOfLines={1} adjustsFontSizeToFit>
                  {figures === undefined ? '—' : groupDigits(figures.equity)}
                  <Text style={styles.equityCurrency}> {currency}</Text>
                </Text>
                <View style={styles.split}>
                  <View style={styles.splitCell}>
                    <Text style={styles.label}>{t('account.balance')}</Text>
                    <Text style={styles.value}>
                      {groupDigits(figures?.balance ?? account.balance)}
                    </Text>
                  </View>
                  <View style={styles.splitCell}>
                    <Text style={styles.label}>{t('account.floating')}</Text>
                    <PnlText value={figures?.floatingPnl ?? null} style={styles.value} />
                  </View>
                </View>
                <Text style={styles.kindNote}>
                  {t(account.type === 'LIVE' ? 'account.liveNote' : 'account.demoNote')}
                </Text>
              </View>
            </Entrance>

            <Entrance delay={80}>
              <Section title={t('account.marginTitle')}>
                <Row label={t('account.margin')} value={figures?.usedMargin} />
                <Row label={t('account.freeMargin')} value={figures?.freeMargin} />
                <Row
                  label={t('account.marginLevel')}
                  value={
                    figures === undefined
                      ? undefined
                      : figures.marginLevel === null
                        ? t('account.noMarginInUse')
                        : `${figures.marginLevel}%`
                  }
                  plain={figures?.marginLevel === null}
                />
                {settings === null ? null : (
                  <Gauge
                    level={figures?.marginLevel ?? null}
                    call={settings.marginCallLevelPercent}
                    stopOut={settings.stopOutLevelPercent}
                    t={t}
                  />
                )}
              </Section>
            </Entrance>

            <Entrance delay={140}>
              <Section title={t('account.performance')}>
                <Row label={t('account.realizedToday')} value={figures?.realizedPnlToday} signed />
                <Row label={t('account.realizedTotal')} value={figures?.realizedPnlTotal} signed />
              </Section>
            </Entrance>

            <Entrance delay={200}>
              <Section title={t('account.details')}>
                <Row label={t('account.number')} value={account.number} plain />
                <Row
                  label={t('account.type')}
                  value={t(account.type === 'LIVE' ? 'account.type.LIVE' : 'account.type.DEMO')}
                  plain
                />
                <Row label={t('account.status')} value={statusWords(account.status, t)} plain />
                <Row label={t('account.currency')} value={account.currency} plain />
                <Row label={t('account.leverage')} value={`1:${account.leverage}`} plain />
                <Row label={t('account.opened')} value={day(account.createdAt)} plain />
                {settings === null ? null : (
                  <>
                    <Row
                      label={t('account.marginCall')}
                      value={`${settings.marginCallLevelPercent}%`}
                      plain
                    />
                    <Row
                      label={t('account.stopOut')}
                      value={`${settings.stopOutLevelPercent}%`}
                      plain
                    />
                    {settings.maxOpenPositions === null ? null : (
                      <Row
                        label={t('account.maxPositions')}
                        value={String(settings.maxOpenPositions)}
                        plain
                      />
                    )}
                    {settings.maxPositionVolume === null ? null : (
                      <Row
                        label={t('account.maxVolume')}
                        value={settings.maxPositionVolume}
                        plain
                      />
                    )}
                  </>
                )}
              </Section>
            </Entrance>

            <Entrance delay={260}>
              <Section title={t('account.activity')}>
                {ledger === null ? (
                  <Text style={styles.muted}>{t('common.loading')}</Text>
                ) : ledger.length === 0 ? (
                  <Text style={styles.muted}>{t('account.noActivity')}</Text>
                ) : (
                  ledger.map((entry, index) => (
                    <View
                      key={entry.id}
                      style={[styles.entry, index === 0 ? null : styles.entryRule]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.entryType}>{ledgerWords(entry.type, t)}</Text>
                        <Text style={styles.entryWhen}>{moment(entry.createdAt)}</Text>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={[styles.entryAmount, { color: signColor(entry.amount) }]}>
                          {formatSigned(groupDigits(entry.amount))}
                        </Text>
                        <Text style={styles.entryWhen}>
                          {t('account.balanceAfter', { amount: groupDigits(entry.balanceAfter) })}
                        </Text>
                      </View>
                    </View>
                  ))
                )}
              </Section>
            </Entrance>

            {chosen.length > 1 ? (
              <Entrance delay={320}>
                <Section title={t('more.accounts')}>
                  {chosen.map((other, index) => {
                    const active = other.id === account.id;
                    return (
                      <Pressable
                        key={other.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        onPress={() => select(other.id)}
                        style={({ pressed }) => [
                          styles.other,
                          index === 0 ? null : styles.entryRule,
                          pressed ? { opacity: 0.6 } : null,
                        ]}
                      >
                        <AccountTypeBadge type={other.type} small />
                        <Text style={[styles.otherNumber, active ? styles.otherActive : null]}>
                          #{other.number}
                        </Text>
                        <Text style={styles.otherBalance}>
                          {groupDigits(other.balance)} {other.currency}
                        </Text>
                        <View style={[styles.radio, active ? styles.radioOn : null]} />
                      </Pressable>
                    );
                  })}
                </Section>
              </Entrance>
            ) : null}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

/** A label and its figure. `undefined` is a dash: not loaded is not zero. */
function Row({
  label,
  value,
  signed = false,
  plain = false,
}: {
  label: string;
  value: string | undefined;
  signed?: boolean;
  /** Words or an identifier: not regrouped as a number. */
  plain?: boolean;
}): React.ReactElement {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      {signed ? (
        <PnlText value={value ?? null} style={styles.rowValue} />
      ) : (
        <Text
          style={[
            styles.rowValue,
            plain ? styles.rowWords : null,
            { writingDirection: NUMERIC_DIRECTION },
          ]}
          numberOfLines={1}
        >
          {value === undefined ? '—' : plain ? value : groupDigits(value)}
        </Text>
      )}
    </View>
  );
}

function StatusPill({ status, t }: { status: string; t: Translate }): React.ReactElement {
  const ok = status === 'ACTIVE';
  return (
    <View
      style={[
        styles.status,
        { backgroundColor: ok ? theme.colors.accentTint : theme.colors.sellTint },
      ]}
    >
      <Text
        style={[styles.statusText, { color: ok ? theme.colors.accent : theme.colors.negative }]}
      >
        {statusWords(status, t)}
      </Text>
    </View>
  );
}

const ZONE_COLOR: Record<MarginZone, () => string> = {
  none: () => theme.colors.textFaint,
  safe: () => theme.colors.positive,
  call: () => theme.colors.warning,
  stopOut: () => theme.colors.negative,
};

function Gauge({
  level,
  call,
  stopOut,
  t,
}: {
  level: string | null;
  call: string;
  stopOut: string;
  t: Translate;
}): React.ReactElement {
  const gauge = marginGauge(level, call, stopOut);
  return (
    <View style={styles.gauge}>
      <View style={styles.track}>
        <View
          style={[
            styles.fill,
            { width: `${gauge.fill * 100}%`, backgroundColor: ZONE_COLOR[gauge.zone]() },
          ]}
        />
        <View
          style={[
            styles.mark,
            { left: `${gauge.stopOutAt * 100}%`, backgroundColor: theme.colors.negative },
          ]}
        />
        <View
          style={[
            styles.mark,
            { left: `${gauge.callAt * 100}%`, backgroundColor: theme.colors.warning },
          ]}
        />
      </View>
      <View style={styles.legend}>
        <Text style={[styles.legendText, { color: theme.colors.negative }]}>
          {t('account.stopOutAt', { level: stopOut })}
        </Text>
        <Text style={[styles.legendText, { color: theme.colors.warning }]}>
          {t('account.marginCallAt', { level: call })}
        </Text>
      </View>
    </View>
  );
}

function statusWords(status: string, t: Translate): string {
  const key = `account.status.${status}`;
  return key in MESSAGES.en ? t(key as MessageKey) : status;
}

function ledgerWords(type: string, t: Translate): string {
  const key = `account.ledger.${type}`;
  return key in MESSAGES.en ? t(key as MessageKey) : type;
}

const pad = (value: number) => String(value).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 2 Dec 2026, in the phone's own time zone. */
function day(iso: string): string {
  const at = new Date(iso);
  return `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''} ${at.getFullYear()}`;
}

/** 2 Dec 2026, 14:05. */
function moment(iso: string): string {
  const at = new Date(iso);
  return `${day(iso)}, ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

const styles = themedStyles(() => ({
  content: { padding: theme.spacing(2), paddingBottom: theme.spacing(5) },
  hero: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg + 4,
    borderWidth: 1,
    borderLeftWidth: 4,
    padding: theme.spacing(2),
    marginBottom: theme.spacing(1.5),
  },
  heroHead: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: theme.spacing(2) },
  heroBadges: { alignItems: 'flex-end', gap: 6 },
  heroNumber: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.title,
  },
  heroSub: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: 2,
  },
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  equity: {
    fontFamily: theme.font.monoHeavy,
    color: theme.colors.text,
    fontSize: 34,
    marginTop: 2,
    writingDirection: NUMERIC_DIRECTION,
  },
  equityCurrency: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  split: {
    flexDirection: 'row',
    marginTop: theme.spacing(1.5),
    paddingTop: theme.spacing(1.5),
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  splitCell: { flex: 1, gap: 2 },
  value: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    writingDirection: NUMERIC_DIRECTION,
    alignSelf: 'flex-start',
  },
  kindNote: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(1.5),
  },
  status: { borderRadius: theme.radius.pill, paddingHorizontal: 9, paddingVertical: 3 },
  statusText: { fontFamily: theme.font.semibold, fontSize: theme.type.caption },
  section: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  sectionTitle: {
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom: theme.spacing(0.5),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    gap: theme.spacing(2),
  },
  rowLabel: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  rowValue: {
    fontFamily: theme.font.mono,
    color: theme.colors.text,
    fontSize: theme.type.small + 1,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowWords: { fontFamily: theme.font.semibold, fontSize: theme.type.small },
  gauge: { marginTop: theme.spacing(1), marginBottom: theme.spacing(0.5) },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: theme.colors.surfaceRaised,
    overflow: 'hidden',
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 4 },
  mark: { position: 'absolute', top: 0, bottom: 0, width: 2, marginLeft: -1 },
  legend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  legendText: { fontFamily: theme.font.medium, fontSize: theme.type.caption },
  muted: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    paddingVertical: theme.spacing(1),
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: theme.spacing(1.5),
  },
  entryRule: { borderTopWidth: 1, borderTopColor: theme.colors.border },
  entryType: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.small,
  },
  entryWhen: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
    marginTop: 2,
  },
  entryAmount: { fontFamily: theme.font.monoBold, fontSize: theme.type.small + 1 },
  other: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: theme.spacing(1.25),
  },
  otherNumber: {
    flex: 1,
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  otherActive: { fontFamily: theme.font.bold, color: theme.colors.text },
  otherBalance: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: theme.colors.borderStrong,
  },
  radioOn: { borderColor: theme.colors.accent, borderWidth: 6 },
}));
