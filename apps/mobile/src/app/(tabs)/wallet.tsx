import React, { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ActionTile } from '../../components/action-tile';
import { BottomSheet } from '../../components/bottom-sheet';
import { useDockSpace } from '../../components/dock';
import type { IconName } from '../../components/icons';
import { RollingFigure } from '../../components/rolling';
import { Row } from '../../components/rows';
import { Stage } from '../../components/stage';
import { Card, Chip, Empty, ErrorNote, Screen, Segmented, SkeletonRows } from '../../components/ui';
import {
  CancelSheet,
  DepositSheet,
  MoveSheet,
  StepsSheet,
  WithdrawSheet,
  providerWords,
  stateWords,
  type Payment,
  type Wallet,
  type Withdrawal,
  type WithdrawalTerms,
} from '../../components/wallet-sheets';
import { useAccounts, type Account } from '../../lib/accounts';
import { NUMERIC_DIRECTION } from '../../lib/direction';
import { briefMoment } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/session';
import { formatSigned, signColor, theme, themedStyles } from '../../lib/theme';
import { usePull, useRead } from '../../lib/use-read';
import { amountText, moneyText, standing } from '../../lib/wallet-rules';

interface Movement {
  id: string;
  type: string;
  /** Signed: what it did to the balance. */
  amount: string;
  balanceAfter: string;
  currency: string;
  accountId: string | null;
  description: string | null;
  createdAt: string;
}

interface Everything {
  wallets: readonly Wallet[];
  /** The wallet on the stage; `null` for somebody no money has reached yet. */
  wallet: Wallet | null;
  movements: readonly Movement[];
  payments: readonly Payment[];
  withdrawals: readonly Withdrawal[];
  providers: readonly string[];
  terms: WithdrawalTerms;
}

type List = 'moves' | 'deposits' | 'withdrawals';
type Open =
  | { at: 'deposit' }
  | { at: 'steps'; payment: Payment }
  | { at: 'withdraw' }
  | { at: 'cancel'; withdrawal: Withdrawal }
  | { at: 'move' };

/**
 * Money that is this person's and in no trading account: what there is, what is
 * on its way in, and what is on its way out.
 *
 * Nothing here makes the balance move by itself. A deposit is an instruction to
 * the payer, and the money appears when the provider says it has it or somebody
 * matches the transfer to its reference. A withdrawal leaves the balance the
 * moment it is asked for, and the list says how far it has got.
 */
export default function WalletScreen(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { accounts, selected, reload: reloadAccounts } = useAccounts();
  const dockSpace = useDockSpace();
  const [chosen, setChosen] = useState<string | null>(null);
  const [list, setList] = useState<List>('moves');
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const home = selected?.currency ?? 'USD';

  const read = useRead<Everything>(
    useCallback(async () => {
      const [{ wallets }, { payments }, { withdrawals }, { providers }] = await Promise.all([
        api.get<{ wallets: Wallet[] }>('/wallet'),
        api.get<{ payments: Payment[] }>('/payments'),
        api.get<{ withdrawals: Withdrawal[] }>('/withdrawals'),
        api.get<{ providers: string[] }>('/payments/providers'),
      ]);
      // The one asked for, or the one in the currency they trade in.
      const wallet =
        wallets.find((one) => one.id === chosen) ??
        wallets.find((one) => one.currency === home) ??
        wallets[0] ??
        null;
      const [movements, terms] = await Promise.all([
        wallet === null
          ? []
          : api
              .get<{ transactions: Movement[] }>(`/wallet/${wallet.id}/transactions`, {
                query: { limit: 50 },
              })
              .then((answer) => answer.transactions),
        api.get<WithdrawalTerms>('/withdrawals/terms', {
          query: { currency: wallet?.currency ?? home },
        }),
      ]);
      return { wallets, wallet, movements, payments, withdrawals, providers, terms };
    }, [api, chosen, home]),
  );
  const pull = usePull(read.reload);
  const all = read.data;
  const wallet = all?.wallet ?? null;
  const currency = wallet?.currency ?? home;
  const mine = <T extends { currency: string }>(rows: readonly T[]) =>
    rows.filter((row) => row.currency === currency);
  const payments = mine(all?.payments ?? []);
  const withdrawals = mine(all?.withdrawals ?? []);
  const waiting = payments.filter(
    (one) => one.status === 'REQUIRES_ACTION' && one.instructions !== null,
  );

  /** What was asked for is done: close the sheet over a screen that shows it. */
  const settled = async (say: string | null, show: List | null) => {
    await Promise.all([read.reload(), reloadAccounts()]);
    setNote(say);
    if (show !== null) setList(show);
    setOpen(null);
  };
  const start = (next: Open) => {
    setNote(null);
    setOpen(next);
  };

  return (
    <View style={{ flex: 1 }}>
      <Stage title={t('screen.wallet')} back right={null}>
        <Text style={styles.label}>{t('wallet.inWallet')}</Text>
        <View style={styles.balance}>
          <RollingFigure
            value={all === null ? '—' : amountText(wallet?.balance ?? '0', currency)}
            size={theme.type.hero}
            style={{ fontFamily: theme.font.monoHeavy, color: theme.colors.inkText }}
          />
          <Text style={styles.currency}>{currency}</Text>
        </View>
        {(all?.wallets.length ?? 0) < 2 ? null : (
          <View style={styles.currencies}>
            <Segmented
              ink
              value={wallet?.id ?? ''}
              onChange={setChosen}
              options={(all?.wallets ?? []).map((one) => ({ value: one.id, label: one.currency }))}
            />
          </View>
        )}
        <View style={styles.actions}>
          <ActionTile
            ink
            icon="deposit"
            label={t('wallet.deposit')}
            disabled={all === null}
            onPress={() => start({ at: 'deposit' })}
          />
          <ActionTile
            ink
            icon="withdraw"
            label={t('wallet.withdraw')}
            disabled={wallet === null}
            onPress={() => start({ at: 'withdraw' })}
          />
          <ActionTile
            ink
            icon="transfer"
            label={t('wallet.move')}
            disabled={all === null}
            onPress={() => start({ at: 'move' })}
          />
        </View>
      </Stage>
      <Screen>
        <ScrollView
          contentContainerStyle={{ paddingBottom: dockSpace }}
          showsVerticalScrollIndicator={false}
          refreshControl={pull}
        >
          {read.failed === null ? null : <ErrorNote message={t('wallet.loadFailed')} />}
          {note === null ? null : (
            <Card>
              <Row icon="check" tone="good" title={note} first last />
            </Card>
          )}
          {all === null ? (
            read.failed === null ? (
              <SkeletonRows label={t('common.loading')} />
            ) : null
          ) : (
            <>
              {wallet !== null && wallet.status !== 'ACTIVE' ? (
                <Card>
                  <Row icon="lock" tone="caution" title={t('wallet.frozen')} first last />
                </Card>
              ) : null}
              {waiting.length === 0 ? null : (
                <Card title={t('wallet.waiting')}>
                  {waiting.map((one, index) => (
                    <Row
                      key={one.id}
                      icon="clock"
                      tone="caution"
                      title={moneyText(one.amount, one.currency)}
                      detail={
                        one.expiresAt === null
                          ? t('wallet.showSteps')
                          : `${t('wallet.showSteps')}, ${t('wallet.until', { when: briefMoment(one.expiresAt) })}`
                      }
                      onPress={() => start({ at: 'steps', payment: one })}
                      last={index === waiting.length - 1}
                    />
                  ))}
                </Card>
              )}
              <View style={styles.lists}>
                <Segmented<List>
                  value={list}
                  onChange={setList}
                  options={[
                    { value: 'moves', label: t('wallet.list.moves') },
                    { value: 'deposits', label: t('wallet.list.deposits') },
                    { value: 'withdrawals', label: t('wallet.list.withdrawals') },
                  ]}
                />
              </View>
              {list === 'moves' ? (
                <Movements rows={all.movements} accounts={accounts} />
              ) : list === 'deposits' ? (
                <Deposits rows={payments} onOpen={(payment) => start({ at: 'steps', payment })} />
              ) : (
                <Withdrawals
                  rows={withdrawals}
                  onCancel={(withdrawal) => start({ at: 'cancel', withdrawal })}
                />
              )}
            </>
          )}
        </ScrollView>
      </Screen>

      <BottomSheet visible={open !== null} onClose={() => setOpen(null)}>
        {open === null || all === null ? null : open.at === 'deposit' ? (
          <DepositSheet
            providers={all.providers}
            currency={currency}
            onStarted={(payment) => {
              void read.reload();
              setList('deposits');
              setOpen(payment.instructions === null ? null : { at: 'steps', payment });
            }}
          />
        ) : open.at === 'steps' ? (
          <StepsSheet payment={open.payment} />
        ) : open.at === 'cancel' ? (
          <CancelSheet
            withdrawal={open.withdrawal}
            onCancelled={() => settled(null, null)}
            onClose={() => setOpen(null)}
          />
        ) : open.at === 'move' ? (
          <MoveSheet
            wallet={wallet}
            accounts={accounts.filter((one) => one.type === 'LIVE' && one.currency === currency)}
            onMoved={(amount) => settled(t('wallet.moved', { amount }), 'moves')}
          />
        ) : wallet === null ? null : (
          <WithdrawSheet
            wallet={wallet}
            terms={all.terms}
            onAsked={() => settled(null, 'withdrawals')}
          />
        )}
      </BottomSheet>
    </View>
  );
}

const MOVED: Readonly<Record<string, IconName>> = {
  DEPOSIT: 'deposit',
  WITHDRAWAL: 'withdraw',
  TRANSFER_IN: 'transfer',
  TRANSFER_OUT: 'transfer',
  ADJUSTMENT: 'pencil',
  FEE: 'coins',
};

function Movements({
  rows,
  accounts,
}: {
  rows: readonly Movement[];
  accounts: readonly Account[];
}): React.ReactElement {
  const t = useT();
  if (rows.length === 0) {
    return <Empty art="history" message={t('wallet.noMoves')} hint={t('wallet.noMovesHint')} />;
  }
  return (
    <Card>
      {rows.map((row, index) => {
        const account = accounts.find((one) => one.id === row.accountId);
        return (
          <Row
            key={row.id}
            icon={MOVED[row.type] ?? 'coins'}
            tone="plain"
            title={stateWords('moves', row.type, t)}
            detail={`${account === undefined ? '' : `#${account.number}, `}${briefMoment(row.createdAt)}`}
            action={
              <View style={styles.figures}>
                <Text style={[styles.amount, { color: signColor(row.amount) }]}>
                  {formatSigned(amountText(row.amount, row.currency))}
                </Text>
                <Text style={styles.after}>
                  {t('wallet.balanceAfter', { amount: amountText(row.balanceAfter, row.currency) })}
                </Text>
              </View>
            }
            first={index === 0}
            last={index === rows.length - 1}
          />
        );
      })}
    </Card>
  );
}

const STANDS = { going: 'caution', done: 'good', ended: 'plain' } as const;
const STAND_ICON = { going: 'clock', done: 'check', ended: 'close' } as const;

function Deposits({
  rows,
  onOpen,
}: {
  rows: readonly Payment[];
  onOpen: (payment: Payment) => void;
}): React.ReactElement {
  const t = useT();
  if (rows.length === 0) return <Empty art="history" message={t('wallet.noDeposits')} />;
  return (
    <Card>
      {rows.map((row, index) => {
        const stands = standing(row.status);
        const said = row.failureReason === null ? '' : `\n${row.failureReason}`;
        return (
          <Row
            key={row.id}
            icon={STAND_ICON[stands]}
            tone={STANDS[stands]}
            title={moneyText(row.amount, row.currency)}
            detail={`${stateWords('payment', row.status, t)}, ${briefMoment(row.settledAt ?? row.createdAt)}\n${providerWords(row.provider, t)}${said}`}
            onPress={
              row.status === 'REQUIRES_ACTION' && row.instructions !== null
                ? () => onOpen(row)
                : undefined
            }
            first={index === 0}
            last={index === rows.length - 1}
          />
        );
      })}
    </Card>
  );
}

function Withdrawals({
  rows,
  onCancel,
}: {
  rows: readonly Withdrawal[];
  onCancel: (withdrawal: Withdrawal) => void;
}): React.ReactElement {
  const t = useT();
  if (rows.length === 0) return <Empty art="history" message={t('wallet.noWithdrawals')} />;
  return (
    <Card>
      {rows.map((row, index) => {
        const stands = standing(row.status);
        // Their own cancelling needs no reason read back to them.
        const said = row.reason === null || row.status === 'CANCELLED' ? '' : `\n${row.reason}`;
        return (
          <Row
            key={row.id}
            icon={STAND_ICON[stands]}
            tone={STANDS[stands]}
            title={moneyText(row.amount, row.currency)}
            detail={`${stateWords('withdrawal', row.status, t)}, ${briefMoment(row.createdAt)}\n${t('wallet.to', { hint: row.destinationHint })}${said}`}
            action={
              row.canCancel ? (
                <Chip label={t('common.cancel')} onPress={() => onCancel(row)} />
              ) : undefined
            }
            first={index === 0}
            last={index === rows.length - 1}
          />
        );
      })}
    </Card>
  );
}

const styles = themedStyles(() => ({
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    marginTop: theme.spacing(1),
  },
  balance: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: theme.spacing(1),
    marginTop: 2,
  },
  currency: {
    fontFamily: theme.font.semibold,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
  },
  currencies: { marginTop: theme.spacing(1.5) },
  actions: { flexDirection: 'row', gap: theme.spacing(1), marginTop: theme.spacing(2) },
  lists: { marginBottom: theme.spacing(1.5) },
  figures: { alignItems: 'flex-end' },
  amount: {
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.body,
    writingDirection: NUMERIC_DIRECTION,
  },
  after: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: 2,
  },
}));
