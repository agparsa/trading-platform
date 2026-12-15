'use client';

import { useT } from '@/lib/use-locale';

/**
 * DEMO or LIVE, in the same two colours everywhere: orange for demo (virtual
 * funds), green for live (real money). The word is always written, so the
 * colour is never the only signal. The phone app's badge, on the web.
 */
export function AccountTypeBadge({ type }: { type: string | undefined }) {
  const t = useT();
  if (type === undefined) return null;
  const live = type === 'LIVE';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-label font-bold uppercase ${
        live
          ? 'bg-terminal-long/15 text-terminal-long'
          : 'bg-terminal-warning/15 text-terminal-warning'
      }`}
      title={live ? t('account.liveNote') : t('account.demoNote')}
    >
      <span
        aria-hidden
        className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-terminal-long' : 'bg-terminal-warning'}`}
      />
      {live ? t('account.typeLive') : t('account.typeDemo')}
    </span>
  );
}
