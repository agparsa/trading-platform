import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { TradingErrorCode, isDomainError, type ExternalNeed } from '@tp/shared-types';
import { ActionButton, AuthField, BrandStage, RiseSheet, Shake } from '../../components/auth';
import { ProviderMark } from '../../components/providers';
import { RingLoader } from '../../components/ring';
import { SecondFactorField } from '../../components/rows';
import { Button, ErrorNote } from '../../components/ui';
import { PROVIDER_NAMES } from '../../lib/external-sign-in';
import { returnedWith, takeTrip, type PendingTrip } from '../../lib/external-trip';
import { useT } from '../../lib/i18n';
import type { MessageKey } from '../../lib/messages';
import { secureStore } from '../../lib/secure-store';
import { useSession } from '../../lib/session';
import { signInErrorText } from '../../lib/sign-in-error';
import { theme, themedStyles } from '../../lib/theme';

type Step =
  | { readonly at: 'working' }
  | { readonly at: 'in' }
  | { readonly at: 'needs'; readonly needs: ExternalNeed }
  | { readonly at: 'code'; readonly challengeToken: string }
  | { readonly at: 'stopped'; readonly message: string; readonly exists: boolean };

/**
 * The trip each arrival belongs to, read from the keychain once: it gives a trip
 * up when it is read, and this page may be drawn again for the same arrival.
 */
const arrivals = new Map<string, Promise<PendingTrip | null>>();
function tripOf(arrival: string): Promise<PendingTrip | null> {
  const trip = arrivals.get(arrival) ?? takeTrip(secureStore);
  arrivals.set(arrival, trip);
  return trip;
}

/**
 * Where Google, Apple and Facebook leave people, on the way back into the app.
 *
 * Usually seen for half a second. It stays only when there is something the
 * provider could not say: an address for the account, an invitation, or the
 * second factor, which a provider's word does not replace.
 */
export default function ExternalSignIn(): React.ReactElement {
  const t = useT();
  const router = useRouter();
  const { height } = useWindowDimensions();
  const given = useLocalSearchParams<{ ticket?: string; error?: string }>();
  const { api, loading, signedIn, completeExternal, completeTwoFactor } = useSession();

  const [trip, setTrip] = useState<PendingTrip | null>(null);
  const [step, setStep] = useState<Step>({ at: 'working' });
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Kept through the steps, in case both are asked for. */
  const added = useRef<{ email?: string; inviteCode?: string }>({});

  const returned = returnedWith(given);
  const ticket = returned?.kind === 'ticket' ? returned.ticket : null;
  const name = trip === null ? '' : PROVIDER_NAMES[trip.provider];

  /** Back to where it was begun, or to where it would have been. */
  const leave = useCallback(
    (purpose: PendingTrip['purpose'] | undefined) => {
      if (router.canGoBack()) router.back();
      else router.replace(purpose === 'connect' ? '/(tabs)/security' : '/');
    },
    [router],
  );

  const collect = useCallback(
    async (held: PendingTrip, presented: string) => {
      const key = { ticket: presented, verifier: held.verifier };
      if (held.purpose === 'connect') {
        await api.post('/auth/external/connect', key, {
          idempotencyKey: `connect:${presented.slice(0, 16)}`,
        });
        leave('connect');
        return;
      }
      const result = await completeExternal({ ...key, ...added.current });
      setTyped('');
      setStep(
        result.kind === 'needs'
          ? { at: 'needs', needs: result.needs }
          : result.kind === 'twoFactorRequired'
            ? { at: 'code', challengeToken: result.challengeToken }
            : { at: 'in' },
      );
    },
    [api, completeExternal, leave],
  );

  const stop = useCallback(
    (caught: unknown) =>
      setStep({
        at: 'stopped',
        message: signInErrorText(caught, t),
        exists: isDomainError(caught) && caught.code === TradingErrorCode.EXTERNAL_ACCOUNT_EXISTS,
      }),
    [t],
  );

  // Once for each arrival, and after the session this phone may already have has
  // been looked for: two answers racing to be kept would leave whichever came second.
  const arrival = ticket ?? (returned?.kind === 'error' ? returned.reason : 'nothing');
  const begun = useRef<string | null>(null);
  useEffect(() => {
    if (loading || begun.current === arrival) return;
    begun.current = arrival;
    void tripOf(arrival).then((held) => {
      setTrip(held);
      // They changed their mind; that is not an error to be shown.
      if (returned?.kind === 'error' && returned.reason === 'cancelled') {
        leave(held?.purpose);
        return;
      }
      const problem: MessageKey | null =
        returned?.kind === 'error'
          ? returned.reason === 'expired'
            ? 'external.expired'
            : 'external.failed'
          : ticket === null || held === null
            ? // Opened by hand, or finished on another phone than the one that
              // began it, which is what keeps somebody else's link from working.
              'external.elsewhere'
            : null;
      if (problem !== null) setStep({ at: 'stopped', message: t(problem), exists: false });
      else if (held !== null && ticket !== null) collect(held, ticket).catch(stop);
    });
  }, [arrival, collect, leave, loading, returned, stop, t, ticket]);

  // The tabs open to somebody signed in; going a render early would be refused.
  useEffect(() => {
    if (step.at === 'in' && signedIn) router.replace('/(tabs)/market');
  }, [router, signedIn, step.at]);

  const submit = () => {
    if (busy || trip === null || ticket === null) return;
    // What is asked for is named as the request names it.
    if (step.at === 'needs') added.current = { ...added.current, [step.needs]: typed.trim() };
    setBusy(true);
    setError(null);
    (step.at === 'code'
      ? completeTwoFactor(step.challengeToken, typed).then(() => setStep({ at: 'in' }))
      : collect(trip, ticket)
    )
      .catch((caught: unknown) => {
        // A mistyped code or invitation is typed again here. Anything else has
        // used the ticket up, and there is nothing left to try again with.
        const again =
          isDomainError(caught) &&
          (step.at === 'code' || caught.code === TradingErrorCode.VALIDATION_FAILED);
        if (again) setError(signInErrorText(caught, t));
        else stop(caught);
      })
      .finally(() => setBusy(false));
  };

  if (step.at === 'working' || step.at === 'in') {
    return (
      <View style={styles.moment} accessibilityLiveRegion="polite">
        <View style={styles.wait}>
          <RingLoader size={96} />
          {trip === null ? null : (
            <View style={styles.mark}>
              <ProviderMark provider={trip.provider} size={30} ink={theme.colors.inkText} />
            </View>
          )}
        </View>
        <Text style={styles.momentTitle}>
          {name === ''
            ? t('common.loading')
            : t(trip?.purpose === 'connect' ? 'external.connecting' : 'external.signingIn', {
                provider: name,
              })}
        </Text>
        <Text style={styles.momentLine}>{t('external.moment')}</Text>
      </View>
    );
  }

  const asked: Readonly<Record<'title' | 'hint', MessageKey>> =
    step.at === 'code'
      ? { title: 'login.twoFactor', hint: 'login.twoFactorHint' }
      : step.at === 'needs' && step.needs === 'email'
        ? { title: 'external.almost', hint: 'external.needEmail' }
        : { title: 'external.almost', hint: 'external.needInvite' };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: theme.colors.surface }}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        bounces={false}
      >
        <BrandStage height={Math.max(220, Math.round(height * 0.3))}>
          {trip === null ? null : (
            <View style={styles.stageMark}>
              <ProviderMark provider={trip.provider} size={34} ink={theme.colors.inkText} />
            </View>
          )}
        </BrandStage>
        <RiseSheet style={styles.sheet}>
          {step.at === 'stopped' ? (
            <>
              <Text style={styles.title}>{t('external.stopped')}</Text>
              <ErrorNote message={step.message} />
              <ActionButton
                label={t(step.exists ? 'login.signIn' : 'external.again')}
                onPress={() => leave(trip?.purpose)}
              />
            </>
          ) : (
            <>
              <Text style={styles.title}>{t(asked.title)}</Text>
              <Text style={styles.hint}>{t(asked.hint, { provider: name })}</Text>
              <Shake signal={error}>{error === null ? null : <ErrorNote message={error} />}</Shake>
              {step.at === 'code' ? (
                <SecondFactorField value={typed} onChange={setTyped} autoFocus />
              ) : (
                <AuthField
                  key={step.needs}
                  label={t(step.needs === 'email' ? 'login.email' : 'external.inviteCode')}
                  icon={step.needs === 'email' ? 'mail' : 'ticket'}
                  value={typed}
                  onChange={setTyped}
                  inputProps={{
                    autoCapitalize: 'none',
                    autoCorrect: false,
                    autoFocus: true,
                    autoComplete: step.needs === 'email' ? 'email' : 'off',
                    keyboardType: step.needs === 'email' ? 'email-address' : 'default',
                    onSubmitEditing: submit,
                  }}
                />
              )}
              <ActionButton
                label={t(step.at === 'code' ? 'login.verify' : 'external.finish')}
                busy={busy}
                disabled={typed.trim() === ''}
                onPress={submit}
              />
              <Button
                label={t('common.cancel')}
                variant="quiet"
                onPress={() => leave(trip?.purpose)}
              />
            </>
          )}
        </RiseSheet>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themedStyles(() => ({
  moment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing(4),
    backgroundColor: theme.colors.ink,
  },
  wait: { width: 96, height: 96, alignItems: 'center', justifyContent: 'center' },
  mark: { position: 'absolute' },
  momentTitle: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading,
    letterSpacing: -0.4,
    marginTop: theme.spacing(3),
    textAlign: 'center',
  },
  momentLine: {
    fontFamily: theme.font.regular,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    marginTop: theme.spacing(0.75),
  },
  stageMark: {
    paddingHorizontal: theme.spacing(2.5),
    paddingBottom: theme.radius.xl + theme.spacing(3),
  },
  sheet: {
    flexGrow: 1,
    marginTop: -theme.radius.xl,
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    paddingHorizontal: theme.spacing(2.5),
    paddingTop: theme.spacing(3),
  },
  title: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading + 4,
    letterSpacing: -0.6,
    marginBottom: theme.spacing(1),
  },
  hint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    lineHeight: 22,
    marginBottom: theme.spacing(2),
  },
}));
