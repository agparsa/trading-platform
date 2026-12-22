'use client';

import type { AccountSummary } from '@/lib/queries';
import { useT } from '@/lib/use-locale';

/** Which account a page is about, when there is more than one to choose from. */
export function AccountSelect({
  accounts,
  value,
  onChange,
  leverage = false,
}: {
  accounts: readonly AccountSummary[];
  value: string | null;
  onChange: (id: string) => void;
  leverage?: boolean;
}) {
  const t = useT();
  if (accounts.length < 2) return null;
  return (
    <select
      className="numeric tp-ctl-md border border-terminal-border bg-terminal-surface font-semibold text-terminal-text"
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
      aria-label={t('nav.account')}
    >
      {accounts.map((row) => (
        <option key={row.id} value={row.id}>
          #{row.number}
          {leverage ? ` · 1:${row.leverage}` : ''}
        </option>
      ))}
    </select>
  );
}
