import { box, boxTitle } from '../../lib/surfaces';
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { AccountTypeBadge } from '../../components/account-type';
import { AccountStage } from '../../components/account-stage';
import { useDockSpace } from '../../components/dock';
import { Stage } from '../../components/stage';
import { PnlText } from '../../components/pnl-text';
import { Empty, ErrorNote, Screen, SkeletonRows } from '../../components/ui';
import { useAccounts } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { groupDigits, shortDay, shortMoment } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useLiveBook } from '../../lib/live';
import { applyAccount } from '../../lib/live-book';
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
  const dockSpace = useDockSpace();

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
    <View style={{ flex: 1 }}>
      <Stage
        title={t('screen.account')}
        back
        arc={false}
        // The account screen is the account: its kind, and the state it is in.
        right={
          account === undefined ? null : (
            <View style={styles.badges}>
              {account.status === 'ACTIVE' ? null : (
                <Text style={styles.status}>{statusWords(account.status, t)}</Text>
              )}
              <AccountTypeBadge type={account.type} onInk />
            </View>
          )
        }
      >
        <AccountStage
          figures={figures}
          balance={account?.balance}
          currency={currency}
          levels={
            settings === null
              ? null
              : { call: settings.marginCallLevelPercent, stopOut: settings.stopOutLevelPercent }
          }
        />
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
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
            <SkeletonRows label={t('common.loading')} />
          ) : account === undefined ? (
            <Empty message={t('account.none')} />
          ) : (
            <>
              <Text style={styles.kindNote}>
                {t(account.type === 'LIVE' ? 'account.liveNote' : 'account.demoNote')}
              </Text>

              <Section title={t('account.performance')}>
                <Row label={t('account.realizedToday')} value={figures?.realizedPnlToday} signed />
                <Row label={t('account.realizedTotal')} value={figures?.realizedPnlTotal} signed />
              </Section>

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
                <Row label={t('account.opened')} value={shortDay(account.createdAt)} plain />
                {/* In full here: the ring on the stage has room for the whole part. */}
                <Row
                  label={t('account.marginLevel')}
                  value={
                    figures === undefined
                      ? undefined
                      : figures.marginLevel === null
                        ? t('account.noMarginInUse')
                        : `${figures.marginLevel}%`
                  }
                  plain
                />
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
                        <Text style={styles.entryWhen}>{shortMoment(entry.createdAt)}</Text>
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

              {chosen.length > 1 ? (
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
              ) : null}
            </>
          )}
        </ScrollView>
      </Screen>
    </View>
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

function statusWords(status: string, t: Translate): string {
  const key = `account.status.${status}`;
  return key in MESSAGES.en ? t(key as MessageKey) : status;
}

function ledgerWords(type: string, t: Translate): string {
  const key = `account.ledger.${type}`;
  return key in MESSAGES.en ? t(key as MessageKey) : type;
}

const styles = themedStyles(() => ({
  badges: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  status: {
    fontFamily: theme.font.semibold,
    color: theme.colors.inkDown,
    fontSize: theme.type.small,
  },
  kindNote: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginHorizontal: theme.spacing(0.5),
    marginBottom: theme.spacing(1.5),
  },
  section: {
    ...box(),
    paddingHorizontal: theme.spacing(2),
    paddingTop: theme.spacing(1.75),
    paddingBottom: theme.spacing(1),
    marginBottom: theme.spacing(1.5),
  },
  sectionTitle: { ...boxTitle(), marginBottom: theme.spacing(0.5) },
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
    fontSize: theme.type.small + 1,
  },
  rowValue: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    flexShrink: 1,
    textAlign: 'right',
  },
  rowWords: { fontFamily: theme.font.semibold, fontSize: theme.type.small + 1 },
  muted: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    paddingVertical: theme.spacing(1),
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    gap: theme.spacing(1.5),
  },
  entryRule: { borderTopWidth: 1, borderTopColor: theme.colors.border },
  entryType: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.small + 1,
  },
  entryWhen: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
    marginTop: 2,
  },
  entryAmount: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.body },
  other: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: theme.control.lg,
    gap: theme.spacing(1.25),
  },
  otherNumber: {
    flex: 1,
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
  },
  otherActive: { fontFamily: theme.font.bold, color: theme.colors.text },
  otherBalance: {
    fontFamily: theme.font.mono,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: theme.radius.pill,
    borderWidth: 2,
    borderColor: theme.colors.borderStrong,
  },
  radioOn: { borderColor: theme.colors.accent, borderWidth: 6 },
}));
