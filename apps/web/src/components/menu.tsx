'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@tp/ui';

/**
 * A button that opens a short menu under it — the chart type, the studies,
 * "Close all ▾" — the way a trading platform's toolbars work.
 *
 * Keyboard first: the menu takes the focus when it opens, arrows move through
 * its items, Escape closes it and puts the focus back on the button, and a
 * press anywhere else closes it. Items are real buttons with menu roles, so a
 * screen reader hears "menu item checkbox, checked".
 *
 * The menu is drawn in a layer of its own at the top of the page (inside the
 * full-screen element when there is one), fixed under its button — or above
 * it when the button is near the foot of the screen — so a toolbar that
 * scrolls sideways, or a panel that clips, cannot cut it off.
 */
export function Dropdown({
  label,
  title,
  ariaLabel,
  buttonClassName,
  menuClassName,
  align = 'start',
  disabled = false,
  testId,
  children,
}: {
  label: React.ReactNode;
  title?: string;
  ariaLabel?: string;
  buttonClassName?: string;
  menuClassName?: string;
  align?: 'start' | 'end';
  disabled?: boolean;
  testId?: string;
  /** The items; `close` shuts the menu, for an item that acts. */
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const [place, setPlace] = useState<{ top: number; left?: number; right?: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (root.current?.contains(target) || menu.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    // A menu left floating where its button used to be is worse than a closed one.
    const onMove = (event: Event) => {
      if (menu.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    const frame = requestAnimationFrame(() => items(menu.current)[0]?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  /** Under the button, or above it when there is not room below. */
  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    const anchor = button.current?.getBoundingClientRect();
    if (anchor === undefined) return;
    const height = menu.current?.offsetHeight ?? 0;
    const below = anchor.bottom + 4;
    const top =
      below + height > window.innerHeight - 8 && anchor.top - height - 4 > 8
        ? anchor.top - height - 4
        : below;
    const next =
      align === 'end'
        ? { top, right: Math.max(8, window.innerWidth - anchor.right) }
        : { top, left: Math.max(8, anchor.left) };
    setPlace((now) =>
      now !== null && now.top === next.top && now.left === next.left && now.right === next.right
        ? now
        : next,
    );
  }, [open, align]);

  const onMenuKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const list = items(menu.current);
    if (list.length === 0) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => {
      event.preventDefault();
      list[(index + list.length) % list.length]?.focus();
    };
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(list.length - 1);
    else if (event.key === 'Tab') setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => setOpen((now) => !now)}
        className={buttonClassName}
        data-testid={testId}
      >
        {label}
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menu}
              role="menu"
              onKeyDown={onMenuKey}
              className={cn(
                'tp-menu-in tp-float fixed z-50 min-w-44 rounded-xl border border-terminal-border bg-terminal-surface p-1',
                menuClassName,
              )}
              style={
                place === null
                  ? { visibility: 'hidden', top: 0, left: 0 }
                  : { top: place.top, left: place.left, right: place.right }
              }
            >
              {children(close)}
            </div>,
            document.fullscreenElement ?? document.body,
          )
        : null}
    </div>
  );
}

function items(menu: HTMLElement | null): HTMLElement[] {
  if (menu === null) return [];
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')];
}

export function MenuItem({
  onSelect,
  checked,
  kind = 'item',
  icon,
  hint,
  tone = 'default',
  disabled = false,
  children,
}: {
  onSelect: () => void;
  /** For a checkbox or radio item: whether it is on. */
  checked?: boolean;
  kind?: 'item' | 'checkbox' | 'radio';
  icon?: React.ReactNode;
  /** Quiet text at the end of the row: a count, a shortcut. */
  hint?: React.ReactNode;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const role =
    kind === 'checkbox' ? 'menuitemcheckbox' : kind === 'radio' ? 'menuitemradio' : 'menuitem';
  return (
    <button
      type="button"
      role={role}
      aria-checked={kind === 'item' ? undefined : checked === true}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-caption transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-40',
        tone === 'danger'
          ? 'text-terminal-short hover:bg-terminal-short/10 focus-visible:bg-terminal-short/10'
          : 'text-terminal-text hover:bg-terminal-raised focus-visible:bg-terminal-raised',
      )}
    >
      {kind === 'checkbox' ? (
        <span
          aria-hidden
          className={cn(
            'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
            checked === true
              ? 'border-terminal-accent bg-terminal-accent text-terminal-bg'
              : 'border-terminal-muted',
          )}
        >
          {checked === true ? (
            <svg
              viewBox="0 0 12 12"
              className="h-3 w-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="m2.5 6.2 2.3 2.3 4.7-5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : null}
        </span>
      ) : null}
      {icon === undefined ? null : (
        <span
          aria-hidden
          className={cn(
            'flex shrink-0',
            kind === 'radio' && checked === true ? 'text-terminal-accent' : 'text-terminal-muted',
          )}
        >
          {icon}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {kind === 'radio' && checked === true ? (
        <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-terminal-accent" />
      ) : null}
      {hint === undefined ? null : (
        <span className="numeric shrink-0 text-label text-terminal-muted">{hint}</span>
      )}
    </button>
  );
}
