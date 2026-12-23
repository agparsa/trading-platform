import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { SheetBody } from './rows';
import { Button, Chip, Input, Segmented } from './ui';
import type { Account } from '../lib/accounts';
import { money, outcomeText } from '../lib/askings';
import { briefMoment } from '../lib/format';
import { useT } from '../lib/i18n';
import { useLiveBook } from '../lib/live';
import { applyAccount } from '../lib/live-book';
import { MESSAGES, type MessageKey, type Translate } from '../lib/messages';
import { useSession } from '../lib/session';
import { sunken } from '../lib/surfaces';
import { theme, themedStyles } from '../lib/theme';
import { amountProblem, moneyText, mostOf, type AmountLimits } from '../lib/wallet-rules';

export interface Wallet {
  id: string;
  currency: string;
  balance: string;
  status: string;
}

/** A deposit as it was started: what to do next, and what became of it. */
export interface Payment {
  id: string;
  provider: string;
  amount: string;
  currency: string;
  status: string;
  instructions: string | null;
  failureReason: string | null;
  expiresAt: string | null;
  settledAt: string | null;
  createdAt: string;
}

export interface Withdrawal {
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
}

/** What may be asked for now, as the server states it before anything is typed. */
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

/**
 * Asking the server to move money: one asking at a time, under a key that outlives
 * the sheet (`money`), and nothing on screen changes until the server has said so.
 */
function useAsk(fallback: MessageKey): {
  busy: boolean;
  error: string | null;
  ask: <T>(
    request: unknown,
    send: (key: string) => Promise<T>,
    done: (answer: T) => unknown,
  ) => void;
} {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    ask: (request, send, done) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      money
        .ask(request, send)
        .then(done)
        .catch((caught: unknown) => setError(outcomeText(caught, fallback, t)))
        .finally(() => setBusy(false));
    },
  };
}

/**
 * Why the button cannot be pressed, under the field; quiet until something is
 * typed. More than there is needs no sentence of its own: what there is stands
 * right under the field, and turns red (`over`).
 */
function problemText(typed: string, limits: AmountLimits, currency: string, t: Translate) {
  const problem = amountProblem(typed, limits);
  if (problem === null) return { blocked: false, over: false, hint: undefined };
  const over = problem.key === 'wallet.notThatMuch';
  if (over || typed.trim() === '') return { blocked: true, over, hint: undefined };
  const amount = problem.amount;
  return {
    blocked: true,
    over,
    hint: t(
      problem.key,
      amount === undefined ? undefined : { amount: moneyText(amount, currency) },
    ),
  };
}

export function providerWords(provider: string, t: Translate): string {
  return provider === 'manual-bank-transfer' ? t('wallet.provider.bank') : provider;
}

/** Starting a deposit. No money moves: the answer is what to do next. */
export function DepositSheet({
  providers,
  currency,
  onStarted,
}: {
  providers: readonly string[];
  currency: string;
  onStarted: (payment: Payment) => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { busy, error, ask } = useAsk('wallet.depositFailed');
  const [amount, setAmount] = useState('');
  const [provider, setProvider] = useState(providers[0] ?? '');
  if (providers.length === 0) {
    return <SheetBody title={t('wallet.deposit')} hint={t('wallet.noProviders')} />;
  }
  const { blocked, hint } = problemText(amount, {}, currency, t);
  const body = { provider, amount: amount.trim(), currency };
  return (
    <SheetBody title={t('wallet.deposit')} hint={t('wallet.depositNote')} error={error}>
      {providers.length < 2 ? null : (
        <View style={styles.chips} accessibilityLabel={t('wallet.how')}>
          {providers.map((one) => (
            <Chip
              key={one}
              label={providerWords(one, t)}
              active={one === provider}
              onPress={() => setProvider(one)}
            />
          ))}
        </View>
      )}
      <Input
        label={t('wallet.amount', { currency })}
        value={amount}
        onChange={setAmount}
        keyboard="decimal-pad"
        placeholder="0.00"
        hint={hint}
        hintTone="loss"
      />
      <Button
        label={
          blocked
            ? t('wallet.deposit')
            : t('wallet.depositButton', { amount: moneyText(body.amount, currency) })
        }
        busy={busy}
        disabled={blocked}
        onPress={() =>
          ask(
            ['deposit', body],
            (key) => api.post<Payment>('/payments', body, { idempotencyKey: key }),
            onStarted,
          )
        }
      />
    </SheetBody>
  );
}

/**
 * What to do to finish a deposit, exactly as the provider wrote it. The
 * reference is the one thing tying a line on a bank statement to this person, so
 * it can be copied by itself, and be found again after the sheet is closed.
 */
export function StepsSheet({ payment }: { payment: Payment }): React.ReactElement {
  const t = useT();
  const [copied, setCopied] = useState<'steps' | 'reference' | null>(null);
  const copy = (what: 'steps' | 'reference', text: string) => {
    void Clipboard.setStringAsync(text).then(() => setCopied(what));
  };
  const steps = payment.instructions ?? '';
  return (
    <SheetBody
      title={t('wallet.nextStep', { amount: moneyText(payment.amount, payment.currency) })}
      hint={t('wallet.nextStepHint')}
    >
      <View style={styles.steps}>
        <Text style={styles.stepsText} selectable>
          {steps}
        </Text>
      </View>
      <Button
        label={copied === 'reference' ? t('common.copied') : t('wallet.copyReference')}
        onPress={() => copy('reference', payment.id)}
      />
      <Button
        label={copied === 'steps' ? t('common.copied') : t('wallet.copySteps')}
        variant="secondary"
        onPress={() => copy('steps', steps)}
      />
    </SheetBody>
  );
}

/**
 * Asking for money out. The button says the sum, because the wallet is debited
 * the moment it is pressed and a person signs the transfer later.
 */
export function WithdrawSheet({
  wallet,
  terms,
  onAsked,
}: {
  wallet: Wallet;
  terms: WithdrawalTerms;
  onAsked: () => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { busy, error, ask } = useAsk('wallet.withdrawFailed');
  const [amount, setAmount] = useState('');
  const [destination, setDestination] = useState('');

  const closed =
    wallet.status !== 'ACTIVE'
      ? t('wallet.frozen')
      : terms.identityRequired && !terms.identityVerified
        ? t('wallet.identity')
        : terms.nextAllowedAt !== null && Date.parse(terms.nextAllowedAt) > Date.now()
          ? t('wallet.nextFrom', { when: briefMoment(terms.nextAllowedAt) })
          : null;
  if (closed !== null) return <SheetBody title={t('wallet.withdraw')} hint={closed} />;

  const limits: AmountLimits = {
    minimum: terms.minimum,
    maximum: terms.maximum,
    leftToday: terms.remainingToday,
    available: wallet.balance,
  };
  const { blocked, over, hint } = problemText(amount, limits, wallet.currency, t);
  const where = destination.trim();
  const body = { walletId: wallet.id, amount: amount.trim(), destination: where };
  return (
    <SheetBody
      title={t('wallet.withdraw')}
      hint={t('wallet.withdrawHint', {
        minimum: moneyText(terms.minimum, wallet.currency),
        maximum: moneyText(terms.maximum, wallet.currency),
      })}
      error={error}
    >
      <Input
        label={t('wallet.amount', { currency: wallet.currency })}
        value={amount}
        onChange={setAmount}
        keyboard="decimal-pad"
        placeholder="0.00"
        hint={hint}
        hintTone="loss"
        footer={
          <Everything
            available={wallet.balance}
            currency={wallet.currency}
            over={over}
            onPress={() => setAmount(mostOf(wallet.balance, limits))}
          />
        }
      />
      <Input
        label={t('wallet.payTo')}
        value={destination}
        onChange={setDestination}
        lines={2}
        hint={where !== '' && where.length < 8 ? t('wallet.sayWhere') : t('wallet.payToHint')}
      />
      <Button
        label={
          blocked
            ? t('wallet.withdraw')
            : t('wallet.withdrawButton', { amount: moneyText(body.amount, wallet.currency) })
        }
        busy={busy}
        disabled={blocked || where.length < 8 || where.length > 500}
        onPress={() =>
          ask(
            ['withdraw', body],
            (key) => api.post<Withdrawal>('/withdrawals', body, { idempotencyKey: key }),
            onAsked,
          )
        }
      />
    </SheetBody>
  );
}

/** Taking back a withdrawal nobody has decided on; the money returns at once. */
export function CancelSheet({
  withdrawal,
  onCancelled,
  onClose,
}: {
  withdrawal: Withdrawal;
  onCancelled: () => Promise<void>;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { busy, error, ask } = useAsk('wallet.withdrawFailed');
  return (
    <SheetBody
      title={t('wallet.cancelTitle')}
      hint={t('wallet.cancelAsk', { amount: moneyText(withdrawal.amount, withdrawal.currency) })}
      error={error}
    >
      <Button
        label={t('wallet.cancelYes')}
        variant="danger"
        busy={busy}
        onPress={() =>
          ask(
            ['cancel', withdrawal.id],
            (key) =>
              api.post<Withdrawal>(
                `/withdrawals/${withdrawal.id}/cancel`,
                {},
                { idempotencyKey: key },
              ),
            onCancelled,
          )
        }
      />
      <Button label={t('wallet.cancelNo')} variant="secondary" onPress={onClose} />
    </SheetBody>
  );
}

type Direction = 'to-account' | 'to-wallet';

/** Of an account's state, what a transfer out of it is held to. */
interface Free {
  accountId: string;
  freeMargin: string;
  updatedAt: number;
}

/** Between the wallet and a live trading account, in the account's own currency. */
export function MoveSheet({
  wallet,
  accounts,
  onMoved,
}: {
  wallet: Wallet | null;
  /** The live accounts only: practice money goes nowhere. */
  accounts: readonly Account[];
  onMoved: (amount: string) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const { busy, error, ask } = useAsk('wallet.moveFailed');
  const [direction, setDirection] = useState<Direction>('to-account');
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [snapshot, setSnapshot] = useState<Free | undefined>(undefined);
  // What may leave an account moves with the market while the sheet is open.
  const { accounts: figures, versions } = useLiveBook();
  const account = accounts.find((one) => one.id === accountId) ?? accounts[0];

  const id = account?.id;
  useEffect(() => {
    if (id === undefined) return;
    let current = true;
    void api
      .get<Free>(`/accounts/${id}/state`)
      .then((state) => {
        if (current) setSnapshot(state);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, id, versions.account]);
  const held = snapshot !== undefined && snapshot.accountId === id ? snapshot : undefined;
  const free = applyAccount(held, id === undefined ? undefined : figures[id])?.freeMargin ?? null;

  if (account === undefined) {
    return (
      <SheetBody
        title={t('wallet.moveTitle')}
        hint={t('wallet.noAccount', { currency: wallet?.currency ?? 'USD' })}
      />
    );
  }
  if (wallet !== null && wallet.status !== 'ACTIVE') {
    return <SheetBody title={t('wallet.moveTitle')} hint={t('wallet.frozen')} />;
  }

  const available = direction === 'to-wallet' ? free : (wallet?.balance ?? '0');
  const { blocked, over, hint } = problemText(amount, { available }, account.currency, t);
  const body = { accountId: account.id, direction, amount: amount.trim() };
  return (
    <SheetBody
      title={t('wallet.moveTitle')}
      hint={direction === 'to-wallet' ? t('wallet.moveNote') : undefined}
      error={error}
    >
      <Segmented<Direction>
        value={direction}
        onChange={setDirection}
        options={[
          { value: 'to-account', label: t('wallet.toAccount') },
          { value: 'to-wallet', label: t('wallet.toWallet') },
        ]}
      />
      {accounts.length < 2 ? null : (
        <View style={styles.chips}>
          {accounts.map((one) => (
            <Chip
              key={one.id}
              label={`#${one.number}`}
              figures
              active={one.id === account.id}
              onPress={() => setAccountId(one.id)}
            />
          ))}
        </View>
      )}
      <Input
        label={t('wallet.amount', { currency: account.currency })}
        value={amount}
        onChange={setAmount}
        keyboard="decimal-pad"
        placeholder="0.00"
        hint={hint}
        hintTone="loss"
        style={{ marginTop: theme.spacing(1.5) }}
        footer={
          available === null ? undefined : (
            <Everything
              available={available}
              currency={account.currency}
              over={over}
              onPress={() => setAmount(mostOf(available, {}))}
            />
          )
        }
      />
      <Button
        label={
          blocked
            ? t('wallet.move')
            : t('wallet.moveButton', { amount: moneyText(body.amount, account.currency) })
        }
        busy={busy}
        disabled={blocked}
        onPress={() =>
          ask(
            ['move', body],
            (key) =>
              api.post<{ wallet: Wallet; accountBalance: string }>('/wallet/transfer', body, {
                idempotencyKey: key,
              }),
            () => onMoved(moneyText(body.amount, account.currency)),
          )
        }
      />
    </SheetBody>
  );
}

/** What there is, and a press that asks for all of it. */
function Everything({
  available,
  currency,
  over,
  onPress,
}: {
  available: string;
  currency: string;
  /** More than this was typed. */
  over: boolean;
  onPress: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <View style={styles.everything}>
      <Text style={[styles.available, over ? { color: theme.colors.negative } : null]}>
        {t('wallet.notThatMuch', { amount: moneyText(available, currency) })}
      </Text>
      <Chip label={t('wallet.all')} onPress={onPress} />
    </View>
  );
}

/** A state in the reader's words; one this version does not know, as it came. */
export function stateWords(
  kind: 'payment' | 'withdrawal' | 'moves',
  status: string,
  t: Translate,
): string {
  const key =
    kind === 'payment'
      ? `wallet.payment.${status}`
      : kind === 'withdrawal'
        ? `wallet.withdrawal.${status}`
        : `wallet.moves.${status}`;
  return key in MESSAGES.en ? t(key as MessageKey) : status;
}

const styles = themedStyles(() => ({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing(1),
    marginTop: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },
  steps: { ...sunken(), padding: theme.spacing(2) },
  stepsText: {
    fontFamily: theme.font.medium,
    color: theme.colors.text,
    fontSize: theme.type.body,
    lineHeight: 23,
  },
  everything: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing(1),
    marginTop: theme.spacing(1),
  },
  available: {
    flexShrink: 1,
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
}));
