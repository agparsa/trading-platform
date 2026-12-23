import { sunken } from '../lib/surfaces';
import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../components/icons';
import { ActionButton, AuthField, BrandStage, RiseSheet, Shake } from '../components/auth';
import { ProviderButtons } from '../components/providers';
import { PASSWORD_MIN, passwordStrength } from '../lib/password-strength';
import { Button, ErrorNote, Segmented } from '../components/ui';
import { useT } from '../lib/i18n';
import Constants from 'expo-constants';
import { Entrance } from '../components/motion';
import { brandName, useBranding } from '../lib/branding';
import { useSession } from '../lib/session';
import { signInErrorText } from '../lib/sign-in-error';
import { Wordmark } from '../components/logo';
import { apiBaseUrl } from '../lib/api';
import { theme, themedStyles } from '../lib/theme';

/**
 * Signing in, and opening an account.
 *
 * Registration is the server's own — `POST /auth/register` — and leaves the
 * person to sign in: the server sends the address a confirmation link, and
 * nothing here pretends the address is confirmed. A platform open by
 * invitation asks for its code; the field is offered, never required here,
 * because only the server knows which kind of platform it is.
 */
export default function Login(): React.ReactElement {
  const t = useT();
  const { api, ended, signIn, completeTwoFactor } = useSession();
  const branding = useBranding(api);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  const [mode, setMode] = useState<'signIn' | 'register' | 'forgot'>('signIn');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; good: boolean } | null>(
    ended ? { text: t('login.ended'), good: false } : null,
  );
  const [busy, setBusy] = useState(false);

  const attempt = async (run: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await run();
    } catch (caught) {
      // The server's message when it answered; otherwise what went wrong.
      setError(signInErrorText(caught, t, apiHost()));
    } finally {
      setBusy(false);
    }
  };

  const [reveal, setReveal] = useState(false);
  const field = (
    value: string,
    onChange: (value: string) => void,
    label: string,
    icon: IconName,
    extra: Partial<React.ComponentProps<typeof TextInput>> = {},
  ) => {
    const secret = extra.secureTextEntry === true;
    return (
      <AuthField
        label={label}
        icon={icon}
        value={value}
        onChange={onChange}
        secret={secret && !reveal}
        inputProps={{ ...extra, secureTextEntry: secret && !reveal }}
        trailing={
          secret ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={reveal ? t('login.hide') : t('login.show')}
              hitSlop={10}
              onPress={() => setReveal(!reveal)}
            >
              <Icon name={reveal ? 'eyeOff' : 'eye'} color={theme.colors.textMuted} size={18} />
            </Pressable>
          ) : undefined
        }
      />
    );
  };
  const strength = passwordStrength(password);
  const title =
    mode === 'register'
      ? t('login.titleRegister')
      : mode === 'forgot'
        ? t('login.titleForgot')
        : t('login.titleSignIn');
  const sub =
    mode === 'register'
      ? t('login.subRegister')
      : mode === 'forgot'
        ? t('login.subForgot')
        : t('login.subSignIn');

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: theme.colors.surface }}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bounces={false}
      >
        {/* The mark draws itself across the top of the screen on its own ink;
            the form rises over its lower edge as a sheet. */}
        <BrandStage height={Math.max(280, Math.round(height * 0.4))}>
          <View style={styles.brand}>
            <Entrance delay={250}>
              <Wordmark onInk name={brandName(branding, t('app.name'))} size={38} />
            </Entrance>
            <Entrance delay={340}>
              <Text style={styles.subtitle}>{t('login.welcome')}</Text>
            </Entrance>
          </View>
        </BrandStage>

        <RiseSheet delay={300} style={styles.sheet}>
          {/* Keyed by mode: switching sign-in, register and reset fades the
              form in again rather than snapping. */}
          <Entrance key={challengeToken === null ? mode : 'twoFactor'} distance={8}>
            {challengeToken !== null ? (
              <View style={styles.card}>
                <Text style={styles.heading}>{t('login.twoFactor')}</Text>
                <Text style={styles.hint}>{t('login.twoFactorHint')}</Text>
                {error === null ? null : <ErrorNote message={error} />}
                <TextInput
                  style={[styles.input, styles.code]}
                  value={code}
                  onChangeText={setCode}
                  accessibilityLabel={t('login.twoFactor')}
                  placeholder="000000"
                  placeholderTextColor={theme.colors.textFaint}
                  keyboardType="number-pad"
                  maxLength={8}
                  autoFocus
                />
                <Button
                  label={t('login.verify')}
                  busy={busy}
                  disabled={code.length < 6}
                  onPress={() => {
                    // Signed in, this page is gone and the tabs are there.
                    void attempt(() => completeTwoFactor(challengeToken, code));
                  }}
                />
                <Button
                  label={t('common.cancel')}
                  variant="quiet"
                  onPress={() => {
                    setChallengeToken(null);
                    setCode('');
                  }}
                />
              </View>
            ) : (
              <View style={styles.card}>
                <Segmented
                  value={mode === 'forgot' ? 'signIn' : mode}
                  onChange={(next) => {
                    setMode(next);
                    setError(null);
                    setNotice(null);
                  }}
                  options={[
                    { value: 'signIn', label: t('login.signIn') },
                    { value: 'register', label: t('login.register') },
                  ]}
                />
                <Text style={styles.title}>{title}</Text>
                <Text style={styles.titleSub}>{sub}</Text>
                {notice === null ? null : (
                  <View style={[styles.notice, notice.good ? null : styles.noticePlain]}>
                    <Text style={[styles.noticeText, notice.good ? null : styles.noticeTextPlain]}>
                      {notice.text}
                    </Text>
                  </View>
                )}
                <Shake signal={error}>
                  {error === null ? null : <ErrorNote message={error} />}
                </Shake>
                {mode === 'register'
                  ? field(name, setName, t('login.name'), 'user', { autoComplete: 'name' })
                  : null}
                {field(email, setEmail, t('login.email'), 'mail', {
                  autoCapitalize: 'none',
                  autoComplete: 'email',
                  keyboardType: 'email-address',
                  textContentType: 'emailAddress',
                })}
                {mode === 'forgot'
                  ? null
                  : field(password, setPassword, t('login.password'), 'lock', {
                      secureTextEntry: true,
                      autoComplete: mode === 'register' ? 'new-password' : 'current-password',
                    })}
                {mode === 'signIn' ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => {
                      setMode('forgot');
                      setError(null);
                      setNotice(null);
                    }}
                    style={styles.forgot}
                  >
                    <Text style={styles.forgotText}>{t('login.forgot')}</Text>
                  </Pressable>
                ) : null}
                {mode === 'register' ? (
                  <>
                    {/* Guidance, not the rule: the form still refuses fewer than 12. */}
                    <View style={styles.meter} accessibilityElementsHidden>
                      {[1, 2, 3, 4].map((step) => (
                        <View
                          key={step}
                          style={[
                            styles.meterStep,
                            strength >= step
                              ? {
                                  backgroundColor:
                                    strength <= 1
                                      ? theme.colors.negative
                                      : strength === 2
                                        ? theme.colors.warning
                                        : theme.colors.positive,
                                }
                              : null,
                          ]}
                        />
                      ))}
                      {strength === 0 ? null : (
                        <Text style={styles.meterLabel}>
                          {t(`login.strength.${strength}` as const)}
                        </Text>
                      )}
                    </View>
                    <Text
                      style={[
                        styles.hint,
                        styles.rule,
                        password.length > 0 && password.length < PASSWORD_MIN
                          ? styles.ruleShort
                          : null,
                      ]}
                    >
                      {t('login.passwordRule')}
                      {password.length > 0 ? `  ·  ${password.length}/${PASSWORD_MIN}` : ''}
                    </Text>
                    {field(inviteCode, setInviteCode, t('login.inviteCode'), 'ticket', {
                      autoCapitalize: 'none',
                      autoCorrect: false,
                    })}
                    <Text style={[styles.hint, styles.rule]}>{t('login.inviteHint')}</Text>
                  </>
                ) : null}
                <ActionButton
                  label={
                    mode === 'register'
                      ? t('login.register')
                      : mode === 'forgot'
                        ? t('login.sendReset')
                        : t('login.signIn')
                  }
                  busy={busy}
                  disabled={
                    email.trim() === '' ||
                    (mode !== 'forgot' && password === '') ||
                    (mode === 'register' && (name.trim() === '' || password.length < PASSWORD_MIN))
                  }
                  onPress={() => {
                    void attempt(async () => {
                      if (mode === 'forgot') {
                        await api.post(
                          '/auth/password-reset',
                          { email: email.trim() },
                          { idempotencyKey: `reset:${email.trim()}:${Date.now()}` },
                        );
                        // The same words whether or not the address is registered.
                        setNotice({
                          text: t('login.forgotSent', { email: email.trim() }),
                          good: true,
                        });
                        setMode('signIn');
                        return;
                      }
                      if (mode === 'register') {
                        await api.post(
                          '/auth/register',
                          {
                            email: email.trim(),
                            password,
                            displayName: name.trim(),
                            // Sent only when typed: on an open platform an empty
                            // code is no code.
                            ...(inviteCode.trim() === '' ? {} : { inviteCode: inviteCode.trim() }),
                          },
                          { idempotencyKey: `register:${email.trim()}:${Date.now()}` },
                        );
                        setNotice({
                          text: t('login.registered', { email: email.trim() }),
                          good: true,
                        });
                        setMode('signIn');
                        return;
                      }
                      const result = await signIn(email.trim(), password);
                      if (result.twoFactorRequired) {
                        // The challenge travels back on the response and is
                        // single-use; it belongs to this screen's flow.
                        setChallengeToken(result.challengeToken);
                      }
                      // Signed in, this page is gone and the tabs are there.
                    });
                  }}
                />
                {mode === 'forgot' ? null : (
                  <ProviderButtons
                    onError={(caught) =>
                      setError(caught === null ? null : signInErrorText(caught, t, apiHost()))
                    }
                  />
                )}
                {mode === 'forgot' ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => {
                      setMode('signIn');
                      setError(null);
                      setNotice(null);
                    }}
                    style={styles.back}
                  >
                    <Text style={styles.forgotText}>{t('login.backToSignIn')}</Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </Entrance>
          {branding?.supportEmail === null || branding?.supportEmail === undefined ? null : (
            <Text style={styles.support}>{t('login.help', { email: branding.supportEmail })}</Text>
          )}
          <View style={[styles.footer, { paddingBottom: insets.bottom }]}>
            <Text style={styles.version}>
              {brandName(branding, t('app.name'))} · v{Constants.expoConfig?.version ?? ''}
            </Text>
          </View>
        </RiseSheet>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = themedStyles(() => ({
  content: { flexGrow: 1 },
  forgot: { alignSelf: 'flex-end', marginTop: -theme.spacing(0.5), marginBottom: theme.spacing(1) },
  back: { alignSelf: 'center', marginTop: theme.spacing(2) },
  forgotText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.accent,
    fontSize: theme.type.small,
  },
  titleSub: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: 4,
    marginBottom: theme.spacing(2),
  },
  meter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: -theme.spacing(0.5),
    marginBottom: theme.spacing(1.5),
  },
  meterStep: { flex: 1, height: 4, borderRadius: 2, backgroundColor: theme.colors.surfaceRaised },
  meterLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    marginLeft: 6,
    minWidth: 64,
  },
  sheet: {
    flexGrow: 1,
    marginTop: -theme.radius.xl,
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
    paddingHorizontal: theme.spacing(2.5),
    paddingTop: theme.spacing(2.5),
  },
  brand: {
    alignItems: 'flex-start',
    paddingHorizontal: theme.spacing(2.5),
    paddingBottom: theme.radius.xl + theme.spacing(3),
  },
  title: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading + 4,
    letterSpacing: -0.6,
    marginTop: theme.spacing(2.5),
  },
  subtitle: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.body,
    marginTop: theme.spacing(0.5),
  },
  // The sheet is the box; the form inside it draws none of its own.
  card: {},
  heading: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.title,
    marginBottom: 8,
  },
  hint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginBottom: theme.spacing(1),
  },
  rule: { marginTop: -theme.spacing(0.75), marginBottom: theme.spacing(1.5) },
  ruleShort: { color: theme.colors.warning },
  input: {
    ...sunken(),
    fontFamily: theme.font.regular,
    color: theme.colors.text,
    fontSize: theme.type.body,
    minHeight: theme.control.lg,
    paddingHorizontal: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  code: {
    fontFamily: theme.font.mono,
    textAlign: 'center',
    letterSpacing: 8,
    fontSize: theme.type.heading,
  },
  notice: {
    backgroundColor: theme.colors.buyTint,
    borderRadius: theme.radius.sm,
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  noticePlain: { backgroundColor: theme.colors.warningTint },
  noticeText: {
    fontFamily: theme.font.regular,
    color: theme.colors.positive,
    fontSize: theme.type.body,
  },
  noticeTextPlain: { color: theme.colors.warning },
  footer: { alignItems: 'center', marginTop: theme.spacing(3), marginBottom: theme.spacing(2) },
  version: {
    fontFamily: theme.font.mono,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
  },
  support: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    textAlign: 'center',
    marginTop: theme.spacing(2),
  },
}));

/** The host the app talks to, for an error that says which one it could not reach. */
function apiHost(): string | undefined {
  // Parsed by hand: React Native's URL leaves `host` unimplemented.
  try {
    return /^[a-z]+:\/\/([^/?#]+)/i.exec(apiBaseUrl())?.[1];
  } catch {
    return undefined;
  }
}
