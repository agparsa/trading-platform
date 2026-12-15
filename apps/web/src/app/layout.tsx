import type { Metadata, Viewport } from 'next';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import '@fontsource/barlow/800.css';
import '@fontsource/barlow-semi-condensed/500.css';
import '@fontsource/barlow-semi-condensed/600.css';
import '@fontsource/barlow-semi-condensed/700.css';
import './globals.css';
import { Providers } from './providers';
import { THEME_BOOT_SCRIPT } from '@/lib/theme';
import { LOCALE_BOOT_SCRIPT } from '@/lib/locale';

export const metadata: Metadata = {
  title: 'GoTrade.io',
  description: 'Trade the markets from your browser and your phone.',
};

export const viewport: Viewport = {
  // The browser's own chrome, per the system's scheme; the page's theme is
  // the trader's choice and set by the boot script below.
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0f151d' },
    { media: '(prefers-color-scheme: light)', color: '#edf1f5' },
  ],
  width: 'device-width',
  initialScale: 1,
  /**
   * Zoom is **not** capped, and the reason it once was is worth keeping.
   *
   * `maximumScale: 1` was here so a trader double-tapping a Close button did
   * not zoom the page instead of closing a position. That is a real problem
   * with a wrong remedy: it takes pinch-zoom away from everyone who needs it,
   * permanently, to stop an accidental gesture — and somebody who cannot read
   * a price without magnifying it cannot trade at all. WCAG 1.4.4 says as
   * much, and the accessibility audit in `scripts/smoke-web.ts` flagged it on
   * every screen.
   *
   * The gesture is handled where it happens instead: `touch-action:
   * manipulation` in `globals.css` stops double-tap zoom on controls while
   * leaving the page pinchable.
   */
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // `suppressHydrationWarning`: the boot script sets data-theme before React
    // hydrates, so the attribute differs from the server's markup by design —
    // as do `lang` and `dir`, which the locale script sets.
    <html lang="en" dir="ltr" data-theme="dark" suppressHydrationWarning>
      <head>
        {/* Before the first paint, so a light-theme trader never sees a dark flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* And the language: a Persian page is laid out right to left from its first paint. */}
        <script dangerouslySetInnerHTML={{ __html: LOCALE_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
