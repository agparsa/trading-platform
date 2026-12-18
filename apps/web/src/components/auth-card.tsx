'use client';

import type { InputHTMLAttributes, ReactNode } from 'react';
import { BrandStage, Logo, Wordmark } from '@/components/brand';
import { SupportLine, useBrandName } from '@/lib/branding';
import { useT } from '@/lib/use-locale';

/**
 * The frame of every page a person reaches signed out — sign-in, confirming an
 * address, choosing a new password. The brand fills one side (the top, on a
 * phone): the mark and the name over the brand's colours as slow light. The
 * page's form sits beside it (below it, on a phone, rising as a sheet over the
 * stage's edge). One frame, so an emailed link lands somewhere that looks like
 * the place the email came from.
 */
export function AuthFrame({ lead, children }: { lead: string; children: ReactNode }) {
  const brandName = useBrandName();
  const t = useT();
  return (
    <main className="min-h-screen bg-terminal-bg lg:grid lg:grid-cols-2">
      <BrandStage className="tp-auth-stage flex items-center justify-center bg-terminal-surface">
        <div className="flex flex-col items-center px-6 text-center">
          <span className="tp-pop rounded-3xl border border-terminal-border bg-terminal-surface p-2 shadow-2xl">
            <Logo size={88} />
          </span>
          <h1 className="mt-5 text-4xl lg:text-5xl">
            <Wordmark name={brandName} />
          </h1>
          <p className="mt-2 text-base text-terminal-muted">{t('login.tagline')}</p>
        </div>
      </BrandStage>
      <div className="tp-rise relative -mt-8 rounded-t-3xl border-t border-terminal-border bg-terminal-surface px-5 pb-8 pt-6 lg:mt-0 lg:flex lg:items-center lg:justify-center lg:rounded-none lg:border-t-0 lg:bg-terminal-bg">
        <div className="mx-auto w-full max-w-sm">
          <p className="mb-5 text-sm text-terminal-muted">{lead}</p>
          {children}
          <SupportLine />
        </div>
      </div>
    </main>
  );
}

/** The old name of the frame, for the pages that wrap a card of their own. */
export function AuthCard({ lead, children }: { lead: string; children: ReactNode }) {
  return (
    <AuthFrame lead={lead}>
      <div className="space-y-3">{children}</div>
    </AuthFrame>
  );
}

/**
 * A field whose label sits inside it while it is empty and rises to its top
 * edge when it has the focus or a value, so a filled field still names itself.
 * Its edge takes the signal colour while focused. The label wraps the input,
 * so the input's accessible name is the label's text.
 */
export function FloatField({
  label,
  ...input
}: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="relative block">
      <input
        {...input}
        placeholder=" "
        className="peer w-full rounded-lg border border-terminal-border bg-terminal-bg px-3 pb-2 pt-5 text-sm text-terminal-text outline-none transition-colors focus:border-terminal-accent focus:bg-terminal-surface"
      />
      <span className="pointer-events-none absolute left-3 top-1.5 text-label text-terminal-muted transition-all peer-placeholder-shown:top-3 peer-placeholder-shown:text-sm peer-focus:top-1.5 peer-focus:text-label peer-focus:text-terminal-accent">
        {label}
      </span>
    </label>
  );
}

/**
 * Two choices with a lit block that slides to the chosen one: the switch shows
 * where it went.
 */
export function SlideTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly [{ value: T; label: string }, { value: T; label: string }];
  value: T;
  onChange: (value: T) => void;
}) {
  const second = value === options[1].value;
  return (
    <div
      role="tablist"
      className="relative grid grid-cols-2 rounded-lg border border-terminal-border bg-terminal-bg p-1"
    >
      <span
        aria-hidden
        className={`absolute bottom-1 left-1 top-1 w-[calc(50%-4px)] rounded-md border border-terminal-border border-b-terminal-accent bg-terminal-raised transition-transform duration-300 ${
          second ? 'translate-x-full' : 'translate-x-0'
        }`}
      />
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`relative py-2 text-sm transition-colors ${
              active
                ? 'font-semibold text-terminal-text'
                : 'text-terminal-muted hover:text-terminal-text'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The page's main action: the signal colour, full width. While it works, a
 * bar runs along its foot; while it cannot be pressed, it is neutral rather
 * than a faded colour.
 */
export function ActionButton({
  children,
  busy = false,
  disabled = false,
  type = 'submit',
  onClick,
}: {
  children: ReactNode;
  busy?: boolean;
  disabled?: boolean;
  type?: 'submit' | 'button';
  onClick?: () => void;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`relative w-full overflow-hidden rounded-lg py-3 text-sm font-bold transition ${
        disabled && !busy
          ? 'border border-terminal-border bg-terminal-raised text-terminal-muted'
          : 'bg-terminal-accent text-terminal-bg hover:brightness-95 active:scale-95'
      }`}
    >
      {children}
      {busy ? (
        <span
          aria-hidden
          className="tp-run absolute bottom-0 left-0 h-0.5 w-1/3 bg-terminal-bg opacity-60"
        />
      ) : null}
    </button>
  );
}

/** The card's primary button class, for the pages that still use a plain button. */
export const authButtonClass =
  'w-full rounded-lg border border-transparent bg-terminal-accent py-3 text-sm font-bold text-terminal-bg transition-[filter] hover:brightness-95 disabled:opacity-50';
