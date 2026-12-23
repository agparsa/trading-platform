import { PaymentStatus, WithdrawalStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { amountProblem, amountText, moneyText, mostOf, standing } from './wallet-rules';

describe('an amount of money to move', () => {
  const limits = { minimum: '10', maximum: '50000', available: '1250.40', leftToday: null };

  it.each([
    ['', 'wallet.enterAmount'],
    ['  ', 'wallet.enterAmount'],
    ['ten', 'wallet.amountForm'],
    ['1,000', 'wallet.amountForm'],
    ['10.005', 'wallet.amountForm'],
    ['-20', 'wallet.amountForm'],
    ['0', 'wallet.positive'],
    ['0.00', 'wallet.positive'],
    ['9.99', 'wallet.atLeast'],
    ['1250.41', 'wallet.notThatMuch'],
  ])('refuses %j with %s', (typed, key) => {
    expect(amountProblem(typed, limits)?.key).toBe(key);
  });

  it('takes the least, the most, and exactly all there is', () => {
    for (const typed of ['10', '10.00', '1250.40', '1250.4', ' 500 ']) {
      expect(amountProblem(typed, limits), typed).toBeNull();
    }
  });

  it('says the limit that stands in the way, as the server wrote it', () => {
    const rich = { ...limits, available: '90000' };
    expect(amountProblem('60000', rich)).toEqual({ key: 'wallet.atMost', amount: '50000' });
    expect(amountProblem('300', { ...rich, leftToday: '250.00' })).toEqual({
      key: 'wallet.leftToday',
      amount: '250.00',
    });
  });

  it('compares as decimals: a sum a double cannot hold is not let through', () => {
    // 0.1 + 0.2 in doubles is more than 0.3, and a balance of a long number loses its cents.
    expect(amountProblem('0.30', { available: '0.3' })).toBeNull();
    expect(amountProblem('9007199254740993.02', { available: '9007199254740993.01' })?.key).toBe(
      'wallet.amountForm',
    );
    expect(amountProblem('900719925474099.02', { available: '900719925474099.01' })?.key).toBe(
      'wallet.notThatMuch',
    );
  });

  it('lets a transfer between ledgers carry every place the ledger has', () => {
    expect(amountProblem('12.3456', { available: '12.3456', places: 10 })).toBeNull();
    expect(amountProblem('12.3456', { available: '12.3456' })?.key).toBe('wallet.amountForm');
  });

  it('offers all there is, cut to the cent and never above a limit', () => {
    expect(mostOf('1250.409', {})).toBe('1250.40');
    expect(mostOf('0.009', {})).toBe('0.00');
    expect(mostOf('90000', { maximum: '50000' })).toBe('50000.00');
    expect(mostOf('90000', { maximum: '50000', leftToday: '120.5' })).toBe('120.50');
    expect(mostOf('0', {})).toBe('0');
    expect(mostOf('-3', {})).toBe('0');
    // Whatever it offers can be asked for.
    expect(amountProblem(mostOf('1250.409', {}), { available: '1250.409' })).toBeNull();
  });

  it('knows how every state of a deposit and a withdrawal reads', () => {
    const reads = (values: Record<string, string>) =>
      Object.fromEntries(Object.values(values).map((value) => [value, standing(value)]));
    expect(reads(WithdrawalStatus)).toEqual({
      REQUESTED: 'going',
      UNDER_REVIEW: 'going',
      APPROVED: 'going',
      PROCESSING: 'going',
      PAID: 'done',
      REJECTED: 'ended',
      CANCELLED: 'ended',
      FAILED: 'ended',
    });
    expect(reads(PaymentStatus)).toEqual({
      REQUIRES_ACTION: 'going',
      PROCESSING: 'going',
      SUCCEEDED: 'done',
      FAILED: 'ended',
      CANCELLED: 'ended',
      EXPIRED: 'ended',
    });
  });

  it('writes money to its smallest coin, grouped, and never through a float', () => {
    expect(moneyText('10', 'USD')).toBe('10.00 USD');
    expect(moneyText('-1234.5', 'EUR')).toBe('-1,234.50 EUR');
    expect(amountText('9007199254740993.01', 'USD')).toBe('9,007,199,254,740,993.01');
    expect(moneyText('250000', 'JPY')).toBe('250,000 JPY');
    expect(moneyText('12.5', 'XXX')).toBe('12.5 XXX');
  });
});
