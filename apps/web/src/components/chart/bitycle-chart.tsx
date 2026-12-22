'use client';

import { useEffect, useState } from 'react';
import { bitycleChartUrl } from '@/lib/bitycle-chart';
import { useThemeVersion } from '@/lib/use-theme';
import { useT } from '@/lib/use-locale';

/** Past this, the trader is told rather than left looking at an empty frame. */
const SLOW_MS = 15_000;

/**
 * Bitycle's chart in the plot's place, for studying the market.
 *
 * The line under it says what it is: another firm's prices, with none of the
 * trader's positions on it. An order fills at this platform's quote, and a
 * trader who read the fill off this chart would be reading the wrong one.
 *
 * Framed with only what a chart needs: its scripts and its own storage. It
 * cannot navigate this page, and is told the site's name, not the address.
 */
export function BitycleChart({
  code,
  market,
  onBack,
}: {
  code: string;
  market: string;
  onBack: () => void;
}) {
  const t = useT();
  const version = useThemeVersion();
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'slow' | 'ready'>('loading');

  useEffect(() => {
    const mode = document.documentElement.dataset['theme'] === 'light' ? 'light' : 'dark';
    setUrl(bitycleChartUrl(market, mode, window.location.hostname));
  }, [market, version]);

  useEffect(() => {
    if (url === null) return;
    setState('loading');
    const timer = setTimeout(() => setState((now) => (now === 'loading' ? 'slow' : now)), SLOW_MS);
    return () => clearTimeout(timer);
  }, [url]);

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="bitycle-chart">
      <div className="relative min-h-0 flex-1">
        {url === null ? null : (
          <iframe
            key={url}
            src={url}
            title={t('chart.bitycleTitle', { market })}
            className="h-full w-full border-0"
            sandbox="allow-scripts allow-same-origin"
            referrerPolicy="strict-origin"
            allow="fullscreen"
            onLoad={() => setState('ready')}
          />
        )}
        {state === 'ready' ? null : (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-terminal-surface text-caption text-terminal-muted"
          >
            <span>{t(state === 'slow' ? 'chart.bitycleSlow' : 'chart.loading')}</span>
            {state === 'slow' ? (
              <button
                type="button"
                onClick={onBack}
                className="tp-btn rounded-md border border-terminal-border px-3 py-1.5 font-semibold text-terminal-text"
              >
                {t('chart.bitycleBack')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      <p className="shrink-0 border-t border-terminal-border px-3 py-1.5 text-caption text-terminal-muted">
        {t('chart.bitycleNote', { market, code })}
      </p>
    </div>
  );
}
