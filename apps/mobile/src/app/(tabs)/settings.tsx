import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import type {
  NotificationCategory,
  NotificationPreferenceDto,
  NotificationSettingsDto,
} from '@tp/shared-types';
import { useSession } from '../../lib/session';
import {
  Button,
  Card,
  ErrorNote,
  Screen,
  Segmented,
  SkeletonRows,
  Toggle,
} from '../../components/ui';
import { useDockSpace } from '../../components/dock';
import { useAppearance, type AppearancePreference } from '../../lib/appearance';
import { useTour } from '../../lib/tour';
import { theme, themedStyles } from '../../lib/theme';
import { MESSAGES, type MessageKey, type Translate } from '../../lib/messages';
import { OneTapSwitch } from '../../components/one-tap';
import { useT } from '../../lib/i18n';
import { installed } from '../../lib/use-app-update';

function label(category: string, t: Translate): string {
  const key = `category.${category}`;
  return key in MESSAGES.en ? t(key as MessageKey) : category;
}

export default function Settings(): React.ReactElement {
  const t = useT();
  const { api, preferences, refreshPreferences, signOut } = useSession();
  const [error, setError] = useState<string | null>(null);
  const dockSpace = useDockSpace();

  /**
   * Typed as the fields the settings route accepts, not `Record<string, …>`:
   * a record is a body nobody — the compiler included — can check against the
   * route's schema, and `smoke:contracts` compares every body with it.
   */
  const patchSettings = async (patch: Partial<Omit<NotificationSettingsDto, 'categories'>>) => {
    setError(null);
    try {
      await api.patch('/notifications/preferences', patch, {
        idempotencyKey: `prefs:${Date.now()}`,
      });
      await refreshPreferences();
    } catch {
      setError(t('settings.saveFailed'));
    }
  };

  const patchCategory = async (
    category: NotificationCategory,
    patch: Partial<Pick<NotificationPreferenceDto, 'inApp' | 'push' | 'sound' | 'email'>>,
  ) => {
    setError(null);
    try {
      await api.patch(`/notifications/preferences/${category}`, patch, {
        idempotencyKey: `prefs:${category}:${Date.now()}`,
      });
      await refreshPreferences();
    } catch {
      /**
       * The server refuses to mute a risk or security category.
       *
       * It refuses rather than accepting and ignoring, so the switch snaps back
       * and the reason is shown — instead of sitting there off while the
       * notifications keep arriving.
       */
      setError(t('settings.cannotMute'));
      await refreshPreferences();
    }
  };

  if (preferences === null) {
    return (
      <Screen>
        <SkeletonRows label={t('settings.loading')} />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{ paddingBottom: dockSpace }}
        showsVerticalScrollIndicator={false}
      >
        {error === null ? null : <ErrorNote message={error} />}

        <AppearanceCard />

        <OneTapSwitch />

        <Card title={t('settings.notifications')}>
          <Row
            label={t('settings.trading')}
            value={preferences.tradingEnabled}
            onChange={(value) => void patchSettings({ tradingEnabled: value })}
          />
          <Row
            label={t('settings.push')}
            value={preferences.pushEnabled}
            onChange={(value) => void patchSettings({ pushEnabled: value })}
          />
          <Row
            label={t('settings.sound')}
            value={preferences.soundEnabled}
            onChange={(value) => void patchSettings({ soundEnabled: value })}
          />
          <Row
            label={t('settings.vibration')}
            value={preferences.vibrationEnabled}
            onChange={(value) => void patchSettings({ vibrationEnabled: value })}
          />
        </Card>

        <Card title={t('settings.what')}>
          {preferences.categories.map((category) => (
            <Row
              key={category.category}
              label={label(category.category, t)}
              value={category.push}
              disabled={category.unmutable}
              {...(category.unmutable ? { hint: t('settings.alwaysOn') } : {})}
              onChange={(value) =>
                void patchCategory(category.category, { push: value, inApp: value })
              }
            />
          ))}
        </Card>

        {/*
          Email reaches a trader with the app closed — the channel risk alerts
          use when push cannot, which on Android without Firebase is always.
          Every category has a switch; risk alerts start on.
        */}
        <Card title={t('settings.email')}>
          {preferences.categories
            .filter((category) => category.category !== 'SYSTEM')
            .map((category) => (
              <Row
                key={`email-${category.category}`}
                label={label(category.category, t)}
                value={category.email}
                onChange={(value) => void patchCategory(category.category, { email: value })}
              />
            ))}
        </Card>

        <Card title={t('settings.sounds')}>
          {preferences.categories
            .filter((category) => category.category !== 'SYSTEM')
            .map((category) => (
              <Row
                key={`sound-${category.category}`}
                label={label(category.category, t)}
                value={category.sound}
                onChange={(value) => void patchCategory(category.category, { sound: value })}
              />
            ))}
        </Card>

        <Button label={t('common.signOut')} variant="danger" onPress={() => void signOut()} />
        <Text style={styles.version}>{t('settings.version', { version: installed.version })}</Text>
      </ScrollView>
    </Screen>
  );
}

function Row({
  label,
  value,
  onChange,
  disabled = false,
  hint,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  hint?: string;
}): React.ReactElement {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={styles.label}>{label}</Text>
        {hint === undefined ? null : <Text style={styles.hint}>{hint}</Text>}
      </View>
      <Toggle value={value} onChange={onChange} label={label} disabled={disabled} />
    </View>
  );
}

const styles = themedStyles(() => ({
  version: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    textAlign: 'center',
    marginTop: theme.spacing(2),
  },
  appearanceHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: theme.spacing(1),
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: theme.control.md,
    paddingVertical: 2,
    gap: theme.spacing(1.5),
  },
  label: { fontFamily: theme.font.medium, color: theme.colors.text, fontSize: theme.type.body },
  hint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
}));

/** Light, dark or the phone's own setting; applied at once, remembered on this device. */
function AppearanceCard(): React.ReactElement {
  const t = useT();
  const { preference, setPreference } = useAppearance();
  const tour = useTour();
  return (
    <Card title={t('settings.appearance')}>
      <Segmented<AppearancePreference>
        value={preference}
        onChange={setPreference}
        options={[
          { value: 'system', label: t('settings.appearanceSystem') },
          { value: 'dark', label: t('settings.appearanceDark') },
          { value: 'light', label: t('settings.appearanceLight') },
        ]}
      />
      <Text style={styles.appearanceHint}>{t('settings.appearanceHint')}</Text>
      <Button label={t('tour.replay')} variant="quiet" onPress={tour.start} />
    </Card>
  );
}
