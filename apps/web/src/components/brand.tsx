'use client';

import type { ReactNode } from 'react';

/** The product's own name, as it is written. */
export const PRODUCT_NAME = 'GoTrade.io';

/**
 * GoTrade.io's mark: the G of its name in the brand's colours flowing into
 * each other, with a rising arrow, on a dark tile. The same drawing as the
 * phone app's (`apps/mobile/src/components/logo.tsx`) and its launcher icon.
 */
export function Logo({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      role="img"
      aria-label={PRODUCT_NAME}
      className={className}
    >
      <defs>
        <linearGradient id="gt-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#141B33" />
          <stop offset="1" stopColor="#070A14" />
        </linearGradient>
        <linearGradient id="gt-g" x1="0.1" y1="0.9" x2="0.9" y2="0.1">
          <stop offset="0" stopColor="#4F8CFF" />
          <stop offset="0.38" stopColor="#A28BFF" />
          <stop offset="0.72" stopColor="#FF6B6B" />
          <stop offset="1" stopColor="#FFB84D" />
        </linearGradient>
      </defs>
      <rect width="1024" height="1024" rx="232" fill="url(#gt-tile)" />
      <path
        d="M676 348 A240 240 0 1 0 752 512 L560 512"
        fill="none"
        stroke="url(#gt-g)"
        strokeWidth="112"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M600 600 L812 300"
        fill="none"
        stroke="#2DD4BF"
        strokeWidth="72"
        strokeLinecap="round"
      />
      <path
        d="M700 268 L842 258 L832 400 Z"
        fill="#2DD4BF"
        stroke="#2DD4BF"
        strokeWidth="28"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const LETTERS = [
  'text-terminal-brand-blue',
  'text-terminal-brand-coral',
  'text-terminal-brand-amber',
  'text-terminal-brand-blue',
  'text-terminal-brand-teal',
  'text-terminal-brand-violet',
  'text-terminal-brand-coral',
];

/**
 * The name as a wordmark. "GoTrade.io" is set letter by letter in the brand's
 * five colours with ".io" quieter; a firm's own name, from its branding, is set
 * plainly.
 */
export function Wordmark({ name, className = '' }: { name: string; className?: string }) {
  if (name.trim().toLowerCase() !== PRODUCT_NAME.toLowerCase()) {
    return (
      <span className={`font-extrabold tracking-tight text-terminal-text ${className}`}>
        {name}
      </span>
    );
  }
  return (
    <span
      className={`font-extrabold tracking-tight ${className}`}
      role="img"
      aria-label={PRODUCT_NAME}
    >
      {'GoTrade'.split('').map((letter, index) => (
        <span key={index} className={LETTERS[index]} aria-hidden>
          {letter}
        </span>
      ))}
      <span className="text-terminal-muted" aria-hidden>
        .io
      </span>
    </span>
  );
}

/**
 * The brand's stage: the mark itself, as large as the side it is on and running
 * off its edge, on the mark's own ink. It is drawn once as the page opens —
 * the G in one stroke, then the arrow leaving it — and then it stands still.
 * The ink is the same by day and by night, as the icon's is, so the stage
 * carries the night colours with it (`.tp-stage` in globals.css).
 */
export function BrandStage({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`tp-stage relative overflow-hidden ${className}`}>
      <svg
        aria-hidden
        viewBox="210 170 700 700"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 h-full w-full"
      >
        <defs>
          <linearGradient id="gt-stage-g" x1="0.1" y1="0.9" x2="0.9" y2="0.1">
            <stop offset="0" stopColor="#4F8CFF" />
            <stop offset="0.38" stopColor="#A28BFF" />
            <stop offset="0.72" stopColor="#FF6B6B" />
            <stop offset="1" stopColor="#FFB84D" />
          </linearGradient>
        </defs>
        <path
          className="tp-draw"
          pathLength={1}
          d="M676 348 A240 240 0 1 0 752 512 L560 512"
          fill="none"
          stroke="url(#gt-stage-g)"
          strokeWidth="112"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          className="tp-draw tp-draw-late"
          pathLength={1}
          d="M600 600 L812 300"
          fill="none"
          stroke="#2DD4BF"
          strokeWidth="72"
          strokeLinecap="round"
        />
        <path
          className="tp-arrive"
          d="M700 268 L842 258 L832 400 Z"
          fill="#2DD4BF"
          stroke="#2DD4BF"
          strokeWidth="28"
          strokeLinejoin="round"
        />
      </svg>
      <div className="tp-stage-foot relative w-full">{children}</div>
    </div>
  );
}
