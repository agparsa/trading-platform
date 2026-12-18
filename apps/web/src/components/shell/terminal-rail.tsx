'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@tp/ui';
import { useT } from '@/lib/use-locale';
import { Logo } from '../brand';
import { NavIcon } from './nav-icons';
import { TRADER_GROUPS } from './sections';

/**
 * The terminal's side rail: every trader section as an icon down the left
 * edge, as trading platforms keep their navigation — out of the chart's way,
 * one press from anywhere. The same list, grouped the same way, as the menu
 * beside every other page (`TRADER_GROUPS`), so the two cannot disagree.
 *
 * Each link is named by its label (visible on hover as a tip, and to a screen
 * reader always); the chosen one is lit in the signal colour with a bar on its
 * leading edge.
 */
export function TerminalRail({
  showAdmin,
  onHelp,
  onSignOut,
  signOutTitle,
}: {
  showAdmin: boolean;
  onHelp: () => void;
  onSignOut: () => void;
  signOutTitle?: string;
}) {
  const t = useT();
  const pathname = usePathname();

  return (
    <aside className="flex w-14 shrink-0 flex-col items-center border-e border-terminal-border bg-terminal-surface py-2">
      <Link href="/dashboard" aria-label={t('nav.dashboard')} className="mb-2 rounded-lg p-1">
        <Logo size={30} />
      </Link>
      <nav aria-label={t('nav.sections')} className="flex flex-1 flex-col items-center gap-0.5">
        {TRADER_GROUPS.map((group, index) => (
          <div
            key={index}
            className={cn(
              'flex flex-col items-center gap-0.5',
              index === 0 ? null : 'mt-1 border-t border-terminal-border pt-1',
            )}
          >
            {group.items.map((item) => {
              const active = pathname.startsWith(item.href);
              const label = item.key === undefined ? item.label : t(item.key);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={label}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'relative flex h-9 w-10 items-center justify-center rounded-lg transition-colors duration-150',
                    active
                      ? 'bg-terminal-accent/10 text-terminal-accent'
                      : 'text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text',
                  )}
                >
                  {active ? (
                    <span
                      aria-hidden
                      className="absolute -start-2 inset-y-2 w-0.5 rounded-full bg-terminal-accent"
                    />
                  ) : null}
                  <NavIcon name={item.icon} active={active} />
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex flex-col items-center gap-0.5 border-t border-terminal-border pt-1">
        {showAdmin ? (
          <Link
            href="/admin"
            title={t('shell.administration')}
            aria-label={t('shell.administration')}
            className="flex h-9 w-10 items-center justify-center rounded-md text-terminal-warning transition-colors hover:bg-terminal-raised"
          >
            <NavIcon name="roles" />
          </Link>
        ) : null}
        <button
          type="button"
          onClick={onHelp}
          title={t('terminal.shortcuts')}
          aria-label={t('terminal.shortcuts')}
          className="flex h-9 w-10 items-center justify-center rounded-md text-sm font-semibold text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-text"
        >
          ?
        </button>
        <button
          type="button"
          onClick={onSignOut}
          title={signOutTitle ?? t('shell.signOut')}
          aria-label={t('shell.signOut')}
          className="flex h-9 w-10 items-center justify-center rounded-md text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-short"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="h-[18px] w-[18px]"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />
          </svg>
        </button>
      </div>
    </aside>
  );
}
