'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@tp/ui';
import { TOAST_FADE_MS, TOAST_TTL_MS, useToasts, type Toast } from '@/lib/toasts';
import { useT } from '@/lib/use-locale';

/**
 * The toast strip.
 *
 * Bottom-right and narrow, so it never covers the order ticket or the price. A
 * notification that obscures the thing a trader is about to click is worse than
 * no notification.
 */
export function Toasts({
  placement = 'corner',
}: {
  /**
   * `top` on a phone: under the header, over the chart's upper edge — the
   * bottom of a phone screen is the Buy and Sell buttons and the tab bar,
   * which is exactly what a toast must never cover.
   */
  /**
   * `dock`: the desktop terminal's lower-left, over the foot of the watchlist
   * and just above the activity panel, however tall the trader has made it
   * (`--tp-activity-h`, set by the terminal's grid). The lower-right corner is
   * the order ticket's Buy and Sell, which a toast covered every time an order
   * filled — at exactly the moment a trader reaches for the next one — and
   * the activity panel is the positions the toast is about.
   */
  placement?: 'corner' | 'top' | 'dock';
}) {
  const toasts = useToasts((state) => state.toasts);
  const dismiss = useToasts((state) => state.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div
      className={cn(
        'pointer-events-none fixed z-50 flex flex-col gap-2',
        placement === 'top'
          ? 'inset-x-3 top-16'
          : placement === 'dock'
            ? 'start-16 w-64'
            : 'bottom-3 end-3 w-80 max-w-[calc(100vw-1.5rem)]',
      )}
      style={
        placement === 'dock' ? { bottom: 'calc(var(--tp-activity-h, 16rem) + 0.75rem)' } : undefined
      }
      data-testid="toasts"
    >
      {toasts.map((toast) => (
        <ToastCard
          key={toast.id}
          toast={toast}
          placement={placement}
          onDismiss={() => dismiss(toast.id)}
        />
      ))}
    </div>
  );
}

/** Each tone's colour: the edge, the disc behind its icon, and the time running out. */
const TONE: Record<Toast['tone'], { fill: string; disc: string }> = {
  info: { fill: 'bg-terminal-accent', disc: 'bg-terminal-accent/15 text-terminal-accent' },
  success: { fill: 'bg-terminal-long', disc: 'bg-terminal-long/15 text-terminal-long' },
  warning: { fill: 'bg-terminal-warning', disc: 'bg-terminal-warning/15 text-terminal-warning' },
  danger: { fill: 'bg-terminal-short', disc: 'bg-terminal-short/15 text-terminal-short' },
};

/** Where a toast comes in from: the side of the screen its strip sits on. */
const ENTER_FROM: Record<'corner' | 'top' | 'dock', string> = {
  corner: 'translate-x-3',
  top: '-translate-y-2',
  dock: '-translate-x-3',
};

function ToastCard({
  toast,
  placement,
  onDismiss,
}: {
  toast: Toast;
  placement: 'corner' | 'top' | 'dock';
  onDismiss: () => void;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const [leaving, setLeaving] = useState(false);
  /** Fades, then goes: the same exit for the timer and the ×. */
  const leave = useCallback(() => {
    setLeaving(true);
    setTimeout(onDismiss, TOAST_FADE_MS);
  }, [onDismiss]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // A sticky toast is one the trader must actually acknowledge — a stop-out
  // or a refusal, not a fill. Fading it away would be the platform deciding
  // they had read it. Errors are sticky for the same reason.
  const stays = toast.sticky || toast.tone === 'danger';

  useEffect(() => {
    if (stays) return;
    setLeaving(false);
    // `at` changes when the same news replaces the toast: the ten seconds restart.
    const timer = setTimeout(leave, TOAST_TTL_MS);
    return () => clearTimeout(timer);
  }, [stays, toast.id, toast.at, leave]);

  const tone = TONE[toast.tone];
  return (
    <div
      role={toast.tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'tp-float pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-lg border border-terminal-border bg-terminal-surface py-2.5 pe-2 ps-3 text-terminal-text transition-all duration-200 ease-out motion-reduce:transition-none',
        shown && !leaving
          ? 'translate-x-0 translate-y-0 opacity-100'
          : `${ENTER_FROM[placement]} opacity-0`,
      )}
      data-testid="toast"
      data-tone={toast.tone}
    >
      <span aria-hidden className={cn('absolute inset-y-0 start-0 w-1', tone.fill)} />
      <span
        aria-hidden
        className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full', tone.disc)}
      >
        <ToneIcon tone={toast.tone} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-caption font-semibold leading-snug">{toast.title}</p>
        {toast.body === undefined ? null : (
          <p className="mt-0.5 text-label leading-relaxed text-terminal-muted">{toast.body}</p>
        )}
      </div>
      <button
        type="button"
        onClick={leave}
        aria-label={t('toast.dismiss')}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-caption leading-none text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
      >
        ×
      </button>
      {stays ? null : (
        // The ten seconds, running out along the foot. Keyed on `at`, so news
        // that replaces the toast starts it again, as the timer does.
        <span
          key={toast.at}
          aria-hidden
          className={cn('tp-toast-time absolute inset-x-0 bottom-0 h-0.5 opacity-60', tone.fill)}
          style={{ animationDuration: `${TOAST_TTL_MS}ms` }}
        />
      )}
    </div>
  );
}

/** A tick that draws itself, an i, an exclamation, a cross — one per tone. */
function ToneIcon({ tone }: { tone: Toast['tone'] }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn('h-3.5 w-3.5', tone === 'success' ? 'tp-tick' : null)}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tone === 'success' ? (
        <path d="m3.5 8.5 3 3 6-7" />
      ) : tone === 'info' ? (
        <path d="M8 7.5v4.5M8 4.2v.1" />
      ) : tone === 'warning' ? (
        <path d="M8 3.5v5.2M8 11.8v.1" />
      ) : (
        <path d="m4.5 4.5 7 7m0-7-7 7" />
      )}
    </svg>
  );
}
