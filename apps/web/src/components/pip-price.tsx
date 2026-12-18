import { cn } from '@tp/ui';
import { splitPips } from '@/lib/pips';

/**
 * A quote with its pips drawn large, as trading terminals draw it, so the
 * digits that move are the ones the eye lands on. Decorative splitting only:
 * the accessible name is the whole price, read as one number.
 */
export function PipPrice({
  value,
  precision,
  size = 'lg',
  className,
}: {
  value: string | null | undefined;
  precision: number;
  size?: 'md' | 'lg';
  className?: string;
}) {
  if (value === null || value === undefined || value.trim() === '') {
    return <span className={cn('numeric', className)}>—</span>;
  }
  const { head, pips, tail } = splitPips(value, precision);
  return (
    <span className={cn('numeric inline-flex items-start leading-none', className)}>
      <span className="sr-only">{`${head}${pips}${tail}`}</span>
      <span aria-hidden className={cn('self-end', size === 'lg' ? 'text-sm' : 'text-xs')}>
        {head}
      </span>
      <span aria-hidden className={cn('font-semibold', size === 'lg' ? 'text-2xl' : 'text-lg')}>
        {pips}
      </span>
      {tail === '' ? null : (
        <span aria-hidden className={cn('ms-px', size === 'lg' ? 'text-xs' : 'text-micro')}>
          {tail}
        </span>
      )}
    </span>
  );
}
