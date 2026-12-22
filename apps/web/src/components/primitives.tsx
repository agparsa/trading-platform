'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@tp/ui';
import type { MessageKey } from '@/lib/messages';
import { useT } from '@/lib/use-locale';
import { EmptyArtwork, type EmptyArt } from './empty-art';

/** A bordered surface with an optional header strip. */
export function Panel({
  title,
  actions,
  children,
  className,
  bodyClassName,
  page = false,
}: {
  title?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** On a page of its own rather than in the terminal: the header has the page's margins. */
  page?: boolean;
}) {
  /**
   * Spacing between children belongs to the body, which is what holds them.
   * On the section it spaced the header from the body and nothing else, so
   * every form written as `<Panel className="space-y-3 p-4">` had its
   * fields touching.
   */
  const classes = (className ?? '').split(/\s+/).filter(Boolean);
  const between = classes.filter((one) => /^(space-[xy]-|gap-)/.test(one));
  const outer = classes.filter((one) => !between.includes(one));
  return (
    <section
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-xl border border-terminal-border bg-terminal-surface',
        outer.join(' '),
      )}
    >
      {title === undefined ? null : (
        <header
          className={cn(
            'flex shrink-0 items-center justify-between gap-2 border-b border-terminal-border py-1.5',
            page ? 'min-h-12 px-4' : 'min-h-10 px-3',
          )}
        >
          <h2 className="text-body font-semibold text-terminal-text">{title}</h2>
          {actions}
        </header>
      )}
      <div className={cn('min-h-0 flex-1 overflow-auto', between.join(' '), bodyClassName)}>
        {children}
      </div>
    </section>
  );
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  variant = 'pill',
}: {
  /** `labelKey` translates the label; without one it is shown as written. */
  tabs: ReadonlyArray<{ id: T; label: string; labelKey?: MessageKey; count?: number }>;
  active: T;
  onChange: (id: T) => void;
  /**
   * `bar` is a panel's own tab strip, as TradeLocker's activity panel draws
   * one: full-height tabs, the underline on the strip's bottom edge.
   */
  variant?: 'pill' | 'bar';
}) {
  const t = useT();
  /**
   * The chosen tab is marked by a bar in the signal colour under it, and the
   * bar slides from the old tab to the new one (`.tp-slide`), so the eye
   * follows the switch instead of hunting for it. Measured from the buttons
   * themselves, so a label that changes length — a count going from 9 to 10,
   * a translation — moves the bar with it.
   */
  const row = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const button = row.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (button === null || button === undefined) {
      setBar((current) => (current === null ? current : null));
      return;
    }
    const left = button.offsetLeft;
    const width = button.offsetWidth;
    // Only when it moved: a new object every render would re-render forever.
    setBar((current) =>
      current !== null && current.left === left && current.width === width
        ? current
        : { left, width },
    );
  });
  const strip = variant === 'bar';
  return (
    <div
      ref={row}
      role="tablist"
      className={cn('relative flex items-center', strip ? 'h-full gap-0' : 'gap-1')}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === active}
          onClick={() => onChange(tab.id)}
          className={cn(
            'flex shrink-0 items-center whitespace-nowrap transition-colors',
            strip ? 'h-full px-3 text-caption font-medium' : 'tp-ctl-sm',
            tab.id === active
              ? strip
                ? 'text-terminal-text'
                : 'font-semibold text-terminal-text'
              : strip
                ? 'text-terminal-muted hover:text-terminal-text'
                : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
          )}
        >
          {tab.labelKey === undefined ? tab.label : t(tab.labelKey)}
          {tab.count === undefined ? null : (
            <span
              className={cn(
                'ms-1.5 rounded-full px-1.5 text-label',
                tab.id === active && tab.count > 0
                  ? 'bg-terminal-accent/10 text-terminal-accent'
                  : strip
                    ? 'bg-terminal-raised text-terminal-muted'
                    : 'text-terminal-muted',
              )}
            >
              <span className="numeric">{tab.count}</span>
            </span>
          )}
        </button>
      ))}
      {bar === null ? null : (
        <span
          aria-hidden
          className={cn(
            'tp-slide pointer-events-none absolute left-0 rounded-full bg-terminal-accent',
            strip ? 'bottom-0 h-0.5' : '-bottom-0.5 h-0.5',
          )}
          style={
            strip
              ? { width: bar.width - 16, transform: `translateX(${bar.left + 8}px)` }
              : { width: bar.width - 12, transform: `translateX(${bar.left + 6}px)` }
          }
        />
      )}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-caption text-terminal-muted">
        {label}
        {hint}
      </span>
      {children}
    </label>
  );
}

const inputFrame =
  'tp-ctl-md w-full border border-terminal-border bg-terminal-bg text-terminal-text outline-none transition-colors hover:border-terminal-muted/60 focus:border-terminal-accent disabled:opacity-50';

/** A field that holds a figure or a code: monospaced, and left to right in every language. */
export const inputClass = `numeric ${inputFrame}`;

/**
 * A field that holds words — a choice named in the interface's language, or a
 * free-text note. It follows the page's direction and font, so Persian in it
 * reads right to left in the body face rather than spaced out in a monospace.
 */
export const wordInputClass = inputFrame;

/**
 * What a control needs the signed-in person to hold. Given, and not held, the
 * button is disabled and says which capability — rather than being pressed and
 * answered with a 403. The server refuses either way; this is the courtesy of
 * saying so first. See `Gate` in lib/admin-queries.ts.
 */
export interface ButtonGate {
  readonly allowed: boolean;
  readonly requires: string;
}

/**
 * One choice out of a few, side by side: a sunk track with the chosen one
 * raised on it. Every period, filter and mode picker uses these two, so a
 * choice looks like a choice wherever it is.
 */
export const segmentGroup =
  'inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-terminal-border bg-terminal-raised p-0.5';
export function segment(on: boolean): string {
  return cn(
    'tp-ctl-sm font-medium transition-colors duration-150',
    on
      ? // The chosen one is the lighter by day and by night: it is raised.
        'bg-terminal-border text-terminal-text shadow-sm light:bg-terminal-surface'
      : 'text-terminal-muted hover:text-terminal-text',
  );
}

const CONTROL = { sm: 'tp-ctl-sm', md: 'tp-ctl-md', lg: 'tp-ctl-lg' } as const;

export function Button({
  variant = 'neutral',
  size = 'md',
  className,
  gate,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'neutral' | 'primary' | 'long' | 'short' | 'ghost' | 'danger';
  /** `sm` in toolbars and table rows, `md` in forms, `lg` for a page's one action. */
  size?: keyof typeof CONTROL;
  gate?: ButtonGate;
}) {
  const refused = gate !== undefined && !gate.allowed;
  const variants: Record<string, string> = {
    neutral:
      'border border-terminal-border bg-terminal-raised text-terminal-text hover:border-terminal-muted',
    // The signal colour: the one action a panel exists for (apply, save).
    // Pressable fills darken on hover rather than fade: a fade would let the
    // page through and take the label below 4.5:1 on the day desk.
    primary:
      'tp-btn tp-glow-accent bg-terminal-accent font-semibold text-terminal-bg hover:brightness-95',
    long: 'tp-btn tp-glow-long bg-terminal-long text-terminal-bg hover:brightness-95',
    short: 'tp-btn tp-glow-short bg-terminal-short text-terminal-bg hover:brightness-95',
    ghost: 'text-terminal-muted hover:text-terminal-text',
    danger: 'border border-terminal-short/40 text-terminal-short hover:bg-terminal-short/10',
  };
  return (
    <button
      {...props}
      disabled={props.disabled === true || refused}
      title={refused ? `Your role does not carry ${gate.requires}` : props.title}
      data-requires={refused ? gate.requires : undefined}
      className={cn(
        CONTROL[size],
        'font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        variants[variant],
        className,
      )}
    />
  );
}

/** A labelled read-only figure. Used everywhere account state is displayed. */
export function Stat({
  label,
  value,
  tone,
  title,
}: {
  label: string;
  value: React.ReactNode;
  tone?: string;
  title?: string;
}) {
  return (
    <div className="min-w-0" title={title}>
      <p className="text-label text-terminal-muted">{label}</p>
      <p className={cn('numeric mt-0.5 truncate text-sm', tone ?? 'text-terminal-text')}>{value}</p>
    </div>
  );
}

/**
 * An empty panel: a sentence, and — where the panel knows what it is empty
 * of — a small drawing of what would be there (`EmptyArtwork`).
 */
export function EmptyState({ children, art }: { children: React.ReactNode; art?: EmptyArt }) {
  return (
    <div className="flex h-full min-h-24 flex-col items-center justify-center p-6 text-center text-xs text-terminal-muted">
      {art === undefined ? null : <EmptyArtwork art={art} />}
      {children}
    </div>
  );
}

export function SideBadge({ side }: { side: 'BUY' | 'SELL' }) {
  return (
    <span
      className={cn(
        'inline-block min-w-9 rounded px-1.5 py-0.5 text-center text-label font-medium',
        side === 'BUY'
          ? 'bg-terminal-long/15 text-terminal-long'
          : 'bg-terminal-short/15 text-terminal-short',
      )}
    >
      {side}
    </span>
  );
}
