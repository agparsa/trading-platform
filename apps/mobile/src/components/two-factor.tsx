import React, { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AuthField } from './auth';
import { BottomSheet } from './bottom-sheet';
import { PasswordField, Row, SheetBody } from './rows';
import { said } from './sign-in-methods';
import { Button, Card, Chip } from './ui';
import { shortDay } from '../lib/format';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { sunken } from '../lib/surfaces';
import { theme, themedStyles } from '../lib/theme';

export interface TwoFactorStatus {
  readonly enabled: boolean;
  readonly enabledAt: string | null;
  readonly pending: boolean;
  readonly recoveryCodesRemaining: number;
}

type Step =
  | { readonly at: 'off' }
  | { readonly at: 'enrol'; readonly secret: string; readonly uri: string }
  | { readonly at: 'codes'; readonly codes: readonly string[] };

/**
 * A code from an authenticator app, as well as the way in.
 *
 * It could be seen here and changed only on the web, on the reasoning that a
 * phone is easily read over somebody's shoulder. What that came to was that
 * somebody who only has a phone could not protect their account at all. The
 * authenticator is on this phone too, so nothing needs to be scanned: the key is
 * handed straight to it, and written out for the one that will not take it.
 *
 * Nothing is on until a code has been entered, and the recovery codes are shown
 * once, because that is the only time the server can show them.
 */
export function TwoFactor({
  status,
  passwordSet,
  onChanged,
}: {
  status: TwoFactorStatus;
  passwordSet: boolean;
  onChanged: () => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [step, setStep] = useState<Step | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const show = (next: Step | null) => {
    setCode('');
    setPassword('');
    setError(null);
    setCopied(false);
    setStep(next);
  };

  const attempt = (run: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    run()
      .catch((caught: unknown) => setError(said(caught, t)))
      .finally(() => setBusy(false));
  };

  const begin = () =>
    attempt(async () => {
      const offer = await api.post<{ secret: string; otpauthUri: string }>(
        '/auth/2fa/enrol',
        {},
        { idempotencyKey: `2fa-enrol:${Date.now()}` },
      );
      show({ at: 'enrol', secret: offer.secret, uri: offer.otpauthUri });
    });

  const activate = () =>
    attempt(async () => {
      const { recoveryCodes } = await api.post<{ recoveryCodes: string[] }>(
        '/auth/2fa/activate',
        { code: code.trim() },
        { idempotencyKey: `2fa-activate:${Date.now()}` },
      );
      show({ at: 'codes', codes: recoveryCodes });
      onChanged();
    });

  const turnOff = () =>
    attempt(async () => {
      await api.post(
        '/auth/2fa/disable',
        { ...(passwordSet ? { password } : {}), code: code.trim() },
        { idempotencyKey: `2fa-disable:${Date.now()}` },
      );
      show(null);
      onChanged();
    });

  const copy = (text: string) => {
    void Clipboard.setStringAsync(text).then(() => setCopied(true));
  };

  const few = status.enabled && status.recoveryCodesRemaining <= 2;
  return (
    <Card title={t('twoFactor.title')}>
      <Row
        icon="shield"
        tone={status.enabled ? 'good' : 'caution'}
        title={
          status.enabled
            ? status.enabledAt === null
              ? t('common.on')
              : t('twoFactor.on', { date: shortDay(status.enabledAt) })
            : t('twoFactor.off')
        }
        detail={
          status.enabled
            ? status.recoveryCodesRemaining === 0
              ? t('profile.noCodes')
              : t('twoFactor.codesLeft', { n: status.recoveryCodesRemaining })
            : status.pending
              ? t('profile.pending')
              : t('twoFactor.why')
        }
        detailTone={few ? 'caution' : undefined}
        action={
          <Chip
            label={t(status.enabled ? 'twoFactor.turnOff' : 'twoFactor.setUp')}
            onPress={() => {
              if (busy) return;
              if (status.enabled) show({ at: 'off' });
              else begin();
            }}
          />
        }
        last
      />
      {step === null && error !== null ? <Text style={styles.refused}>{error}</Text> : null}

      <BottomSheet visible={step !== null} onClose={() => show(null)}>
        {step === null ? null : step.at === 'off' ? (
          <SheetBody title={t('twoFactor.offTitle')} hint={t('twoFactor.offHint')} error={error}>
            {passwordSet ? (
              <PasswordField
                label={t('methods.password')}
                value={password}
                onChange={setPassword}
                autoFocus
              />
            ) : null}
            <CodeField value={code} onChange={setCode} autoFocus={!passwordSet} />
            <Button
              label={t('twoFactor.turnOff')}
              variant="danger"
              busy={busy}
              disabled={code.trim().length < 6 || (passwordSet && password === '')}
              onPress={turnOff}
            />
          </SheetBody>
        ) : step.at === 'enrol' ? (
          <SheetBody title={t('twoFactor.title')} hint={t('twoFactor.openHint')} error={error}>
            <Button
              label={t('twoFactor.openApp')}
              icon="plus"
              onPress={() => {
                setError(null);
                // Asked for and not looked up first: Android hides from an app
                // which others are there, and would say "none" of one that is.
                Linking.openURL(step.uri).catch(() => setError(t('twoFactor.noApp')));
              }}
              style={{ marginTop: 0 }}
            />
            <View style={styles.key}>
              <Text style={styles.keyText} selectable>
                {inFours(step.secret)}
              </Text>
              <Chip
                label={t(copied ? 'common.copied' : 'common.copy')}
                accessibilityLabel={t('twoFactor.copyKey')}
                onPress={() => copy(step.secret)}
              />
            </View>
            <Text style={styles.then}>{t('twoFactor.codeHint')}</Text>
            <CodeField value={code} onChange={setCode} />
            <Button
              label={t('twoFactor.setUp')}
              busy={busy}
              disabled={code.trim().length < 6}
              onPress={activate}
            />
          </SheetBody>
        ) : (
          <SheetBody title={t('twoFactor.recoveryTitle')} hint={t('twoFactor.recovery')}>
            <View style={styles.codes}>
              {step.codes.map((one) => (
                <Text key={one} style={styles.oneCode} selectable>
                  {one}
                </Text>
              ))}
            </View>
            <Button
              label={t(copied ? 'common.copied' : 'twoFactor.copyCodes')}
              variant="secondary"
              onPress={() => copy(step.codes.join('\n'))}
            />
            <Button label={t('twoFactor.saved')} onPress={() => show(null)} />
          </SheetBody>
        )}
      </BottomSheet>
    </Card>
  );
}

function CodeField({
  value,
  onChange,
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}): React.ReactElement {
  const t = useT();
  return (
    <AuthField
      label={t('twoFactor.code')}
      icon="shield"
      value={value}
      onChange={onChange}
      inputProps={{
        autoFocus,
        autoCorrect: false,
        autoCapitalize: 'none',
        autoComplete: 'one-time-code',
      }}
    />
  );
}

/** A key as somebody types it out: in fours. */
function inFours(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

const styles = themedStyles(() => ({
  refused: {
    fontFamily: theme.font.medium,
    color: theme.colors.negative,
    fontSize: theme.type.small,
    marginTop: theme.spacing(1),
  },
  key: {
    ...sunken(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    padding: theme.spacing(1.5),
    marginTop: theme.spacing(1.5),
  },
  keyText: {
    flex: 1,
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    lineHeight: 22,
  },
  then: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    marginTop: theme.spacing(2),
    marginBottom: theme.spacing(1),
  },
  codes: {
    ...sunken(),
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: theme.spacing(1.5),
    rowGap: theme.spacing(1),
  },
  oneCode: {
    width: '50%',
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    textAlign: 'center',
  },
}));
