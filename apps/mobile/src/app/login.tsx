import { sunken } from '../lib/surfaces';
import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../components/icons';
import {
  ActionButton,
  AuthField,
  BrandStage,
  RiseSheet,
  Shake,
  SlideTabs,
} from '../components/auth';
import { passwordStrength } from '../lib/password-strength';
import { Button, ErrorNote } from '../components/ui';
import { useT } from '../lib/i18n';
import Constants from 'expo-constants';
import { Entrance, PopIn } from '../components/motion';
import { brandName, useBranding } from '../lib/branding';
import { useSession } from '../lib/session';
import { signInErrorText } from '../lib/sign-in-error';
import { Logo, Wordmark } from '../components/logo';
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
  const { api, signIn, completeTwoFactor } = useSession();
  const branding = useBranding(api);
  const router = useRouter();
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
  const [notice, setNotice] = useState<string | null>(null);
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
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.colors.background }}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bounces={false}
      >
        {/* The brand fills the top of the screen: the name's colours as light
            moving slowly behind the mark. The form rises over its lower edge
            as a sheet. */}
        <BrandStage height={Math.max(300, Math.round(height * 0.42))}>
          <View style={{ alignItems: 'center', paddingTop: insets.top }}>
            <PopIn delay={150}>
              <View style={styles.logoRing}>
                <Logo size={88} />
              </View>
            </PopIn>
            <Entrance delay={300}>
              <Wordmark name={brandName(branding, t('app.name'))} size={34} />
            </Entrance>
            <Entrance delay={400}>
              <Text style={styles.subtitle}>{t('login.welcome')}</Text>
            </Entrance>
          </View>
        </BrandStage>

        <RiseSheet delay={350} style={styles.sheet}>
          <View style={styles.grabber} />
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
                    void attempt(async () => {
                      await completeTwoFactor(challengeToken, code);
                      router.replace('/(tabs)/market');
                    });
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
                <SlideTabs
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
                  <View style={styles.notice}>
                    <Text style={styles.noticeText}>{notice}</Text>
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
                        password.length > 0 && password.length < 12 ? styles.ruleShort : null,
                      ]}
                    >
                      {t('login.passwordRule')}
                      {password.length > 0 ? `  ·  ${password.length}/12` : ''}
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
                    (mode === 'register' && (name.trim() === '' || password.length < 12))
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
                        setNotice(t('login.forgotSent', { email: email.trim() }));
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
                        setNotice(t('login.registered', { email: email.trim() }));
                        setMode('signIn');
                        return;
                      }
                      const result = await signIn(email.trim(), password);
                      if (result.twoFactorRequired) {
                        // The challenge travels back on the response and is
                        // single-use; it belongs to this screen's flow.
                        setChallengeToken(result.challengeToken);
                        return;
                      }
                      router.replace('/(tabs)/market');
                    });
                  }}
                />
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
  inputRow: {
    ...sunken(),
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    minHeight: theme.control.lg,
    paddingHorizontal: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  inputText: {
    flex: 1,
    fontFamily: theme.font.regular,
    color: theme.colors.text,
    fontSize: theme.type.body,
    minHeight: theme.control.lg,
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
    marginTop: -28,
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: theme.colors.border,
    paddingHorizontal: theme.spacing(2.5),
    paddingTop: theme.spacing(1.5),
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.colors.borderStrong,
    marginBottom: theme.spacing(2),
  },
  logoRing: {
    padding: 8,
    borderRadius: 30,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    marginBottom: theme.spacing(2),
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  logo: {
    width: 72,
    height: 72,
    borderRadius: 22,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading,
    marginTop: theme.spacing(2),
  },
  subtitle: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    marginTop: theme.spacing(0.75),
    textAlign: 'center',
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
  noticeText: {
    fontFamily: theme.font.regular,
    color: theme.colors.positive,
    fontSize: theme.type.body,
  },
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
