'use client';

import { useEffect, useState } from 'react';
import { DomainError, type ExternalProvider } from '@tp/shared-types';
import { useExplain } from '@/lib/error-words';
import { leaveFor } from '@/lib/external-sign-in';
import { PROVIDER_MARKS } from '@/lib/provider-marks';
import { useExternalProviders } from '@/lib/queries';
import { useSession } from '@/lib/session';
import { useT } from '@/lib/use-locale';

/** The names are the companies' own and are not translated. */
export const PROVIDER_NAMES: Readonly<Record<ExternalProvider, string>> = {
  google: 'Google',
  apple: 'Apple',
  facebook: 'Facebook',
};

/** What a mark of one colour is drawn in; `currentColor` is the button's own. */
const MARK_COLOUR: Readonly<Record<ExternalProvider, string>> = {
  google: 'currentColor',
  apple: 'currentColor',
  facebook: '#0866ff',
};

/** A provider's own mark, as it publishes it. Beside its name or on its button, never alone in text. */
export function ProviderMark({
  provider,
  className = 'h-5 w-5',
}: {
  provider: ExternalProvider;
  className?: string;
}) {
  const mark = PROVIDER_MARKS[provider];
  return (
    <svg viewBox={mark.viewBox} className={className} aria-hidden focusable="false">
      {mark.paths.map((path) => (
        <path key={path.d} d={path.d} fill={path.fill ?? MARK_COLOUR[provider]} />
      ))}
    </svg>
  );
}

const COLUMNS = ['', 'grid-cols-1', 'grid-cols-2', 'grid-cols-3'] as const;

/**
 * The other ways in, under the form: one button for each provider this
 * deployment has keys for, and nothing at all when it has none.
 *
 * One provider has room for its words. Two or three stand side by side as their
 * marks alone, which is how each of them allows a button without words, and say
 * the words to whoever cannot see them.
 */
export function ProviderButtons({ onError }: { onError: (message: string | null) => void }) {
  const t = useT();
  const { api } = useSession();
  const explain = useExplain();
  const offered = useExternalProviders();
  const [leaving, setLeaving] = useState<ExternalProvider | null>(null);

  // Back from the provider with the browser's own button: the page is shown as
  // it was left, mid-press, and has to be usable again.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(null);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const providers = offered.data?.providers ?? [];
  if (providers.length === 0) return null;

  const go = (provider: ExternalProvider) => {
    onError(null);
    setLeaving(provider);
    leaveFor(api, provider, 'sign-in').catch((caught: unknown) => {
      setLeaving(null);
      onError(caught instanceof DomainError ? explain(caught, '') : t('login.unreachable'));
    });
  };

  return (
    <div className="tp-rise mt-5" data-testid="provider-buttons">
      <div className="mb-4 flex items-center gap-3 text-label text-terminal-muted">
        <span className="h-px flex-1 bg-terminal-border" aria-hidden />
        {t('login.or')}
        <span className="h-px flex-1 bg-terminal-border" aria-hidden />
      </div>
      <div className={`grid gap-2 ${COLUMNS[providers.length] ?? 'grid-cols-3'}`}>
        {providers.map((provider) => {
          const words = t('login.continueWith', { provider: PROVIDER_NAMES[provider] });
          return (
            <button
              key={provider}
              type="button"
              className="tp-provider tp-ctl-lg font-medium disabled:opacity-60"
              aria-label={words}
              title={words}
              aria-busy={leaving === provider}
              disabled={leaving !== null}
              onClick={() => go(provider)}
            >
              <span className={leaving === provider ? 'animate-pulse' : undefined}>
                <ProviderMark provider={provider} />
              </span>
              {providers.length === 1 ? <span>{words}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
