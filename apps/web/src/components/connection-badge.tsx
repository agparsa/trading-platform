'use client';

import { cn } from '@tp/ui';
import { useRealtime, type ConnectionStatus } from '@/lib/realtime-store';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';

const LABEL: Record<ConnectionStatus, MessageKey> = {
  idle: 'conn.offline',
  connecting: 'conn.connecting',
  live: 'conn.live',
  reconnecting: 'conn.reconnecting',
  offline: 'conn.offline',
};

const STYLE: Record<ConnectionStatus, string> = {
  idle: 'bg-terminal-raised text-terminal-muted',
  connecting: 'bg-terminal-warning/10 text-terminal-warning',
  live: 'bg-terminal-long/10 text-terminal-long',
  reconnecting: 'bg-terminal-warning/10 text-terminal-warning',
  offline: 'bg-terminal-short/10 text-terminal-short',
};

/**
 * Connection state, always visible.
 *
 * A terminal that has quietly lost its feed looks exactly like a quiet market.
 * The trader has to be able to tell those apart at a glance, so this is never
 * hidden and never optimistic — 'Live' means frames are arriving now.
 */
export function ConnectionBadge() {
  const status = useRealtime((state) => state.status);
  const frames = useRealtime((state) => state.framesReceived);
  const t = useT();

  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium',
        STYLE[status],
      )}
      title={t('conn.frames', { frames })}
    >
      <span aria-hidden className="relative flex h-1.5 w-1.5">
        {status === 'live' ? (
          <span className="tp-ping absolute inline-flex h-full w-full rounded-full bg-terminal-long" />
        ) : null}
        <span
          className={cn(
            'relative inline-flex h-1.5 w-1.5 rounded-full',
            status === 'live' ? 'bg-terminal-long' : 'bg-current',
            status === 'connecting' || status === 'reconnecting' ? 'animate-pulse' : '',
          )}
        />
      </span>
      {t(LABEL[status])}
    </span>
  );
}
