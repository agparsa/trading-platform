'use client';

import { THEME_CHOICES, type ThemeChoice } from '@/lib/theme';
import { useThemeChoice } from '@/lib/use-theme';
import { useT } from '@/lib/use-locale';
import type { MessageKey } from '@/lib/messages';
import { segment, segmentGroup } from './primitives';

const LABEL: Readonly<Record<ThemeChoice, MessageKey>> = {
  dark: 'settings.appearance.dark',
  light: 'settings.appearance.light',
  system: 'settings.appearance.system',
};

/**
 * Light, dark, or whatever the operating system is set to — for this browser.
 *
 * Kept per device, like the trading preferences beside it: a phone in the sun
 * and a desk monitor at night want different answers from the same trader.
 */
export function ThemeSettings() {
  const { choice, setChoice } = useThemeChoice();
  const t = useT();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-semibold text-terminal-text">
        {t('settings.appearance')}
      </legend>
      <div role="radiogroup" aria-label={t('settings.appearance')} className={segmentGroup}>
        {THEME_CHOICES.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={choice === value}
            onClick={() => setChoice(value)}
            className={segment(choice === value)}
          >
            {t(LABEL[value])}
          </button>
        ))}
      </div>
      <p className="text-caption text-terminal-muted">{t('settings.appearance.note')}</p>
    </fieldset>
  );
}
