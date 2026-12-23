import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AuthField } from './auth';
import { Icon, type IconName } from './icons';
import { ErrorNote } from './ui';
import { useT } from '../lib/i18n';
import { theme, themedStyles } from '../lib/theme';
import { asciiDigits } from '../lib/typed-number';

/**
 * A line in a box: what it is, how it stands, and what can be done about it.
 *
 * With `onPress` the whole line is the thing to press and says so with a
 * chevron. Without, `action` is: a small button, a switch, a figure.
 */
export function Row({
  icon,
  mark,
  tone = 'accent',
  title,
  detail,
  detailTone,
  action,
  onPress,
  first = false,
  last = false,
}: {
  icon?: IconName;
  /** In place of the icon: a provider's own mark, an instrument's. */
  mark?: React.ReactNode;
  tone?: 'accent' | 'good' | 'bad' | 'caution' | 'plain';
  title: string;
  detail?: string | undefined;
  detailTone?: 'good' | 'bad' | 'caution' | undefined;
  action?: React.ReactNode;
  onPress?: (() => void) | undefined;
  /** At the top of a box that has no title above it. */
  first?: boolean;
  /** The last of its group draws no rule under itself. */
  last?: boolean;
}): React.ReactElement {
  const ink = INK[tone]();
  const body = (
    <>
      {mark === undefined && icon === undefined ? null : (
        <View style={[styles.disc, { backgroundColor: WASH[tone]() }]}>
          {mark ?? (icon === undefined ? null : <Icon name={icon} color={ink} size={19} />)}
        </View>
      )}
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        {detail === undefined ? null : (
          <Text
            style={[styles.detail, detailTone === undefined ? null : { color: INK[detailTone]() }]}
            numberOfLines={4}
          >
            {detail}
          </Text>
        )}
      </View>
      {action ?? null}
      {onPress === undefined ? null : (
        <Icon name="chevron" color={theme.colors.textFaint} size={17} />
      )}
    </>
  );
  if (onPress === undefined) {
    return (
      <View style={[styles.row, first ? styles.first : null, last ? styles.last : null]}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail === undefined ? title : `${title}. ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        first ? styles.first : null,
        last ? styles.last : null,
        pressed ? { opacity: 0.6 } : null,
      ]}
    >
      {body}
    </Pressable>
  );
}

const INK: Readonly<Record<'accent' | 'good' | 'bad' | 'caution' | 'plain', () => string>> = {
  accent: () => theme.colors.accent,
  good: () => theme.colors.positive,
  bad: () => theme.colors.negative,
  caution: () => theme.colors.warning,
  plain: () => theme.colors.text,
};
const WASH: typeof INK = {
  accent: () => theme.colors.accentTint,
  good: () => theme.colors.buyTint,
  bad: () => theme.colors.sellTint,
  caution: () => theme.colors.warningTint,
  plain: () => theme.colors.surfaceRaised,
};

/**
 * What a sheet asks: its question, a sentence about it, what went wrong, and the
 * answer's controls. It scrolls when the keyboard leaves it less room than it
 * needs, which on a small phone is most of the time.
 */
export function SheetBody({
  title,
  hint,
  error = null,
  children,
}: {
  title: string;
  hint?: string | undefined;
  error?: string | null;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <ScrollView
      style={styles.sheet}
      contentContainerStyle={styles.sheetContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      bounces={false}
    >
      <Text style={styles.sheetTitle} accessibilityRole="header">
        {title}
      </Text>
      {hint === undefined ? null : <Text style={styles.sheetHint}>{hint}</Text>}
      {error === null ? null : <ErrorNote message={error} />}
      {children}
    </ScrollView>
  );
}

/** A password, hidden until the person asks to see what they typed. */
export function PasswordField({
  label,
  value,
  onChange,
  fresh = false,
  autoFocus = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** One being chosen, which a password manager offers to make. */
  fresh?: boolean;
  autoFocus?: boolean;
}): React.ReactElement {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <AuthField
      label={label}
      icon="lock"
      value={value}
      onChange={onChange}
      secret={!shown}
      inputProps={{
        autoCapitalize: 'none',
        autoCorrect: false,
        autoFocus,
        autoComplete: fresh ? 'new-password' : 'current-password',
      }}
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shown ? t('login.hide') : t('login.show')}
          hitSlop={10}
          onPress={() => setShown(!shown)}
        >
          <Icon name={shown ? 'eyeOff' : 'eye'} color={theme.colors.textMuted} size={18} />
        </Pressable>
      }
    />
  );
}

/**
 * The second factor: six digits from an authenticator app, on a pad of digits.
 *
 * Or a recovery code, which is longer and has letters in it. The sign-in page
 * took eight digits and nothing else, so the one time those codes are for — the
 * authenticator is gone — was the one time the phone could not take one.
 */
export function SecondFactorField({
  value,
  onChange,
  autoFocus = false,
  recovery: offered = true,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  /** Not where only the app's own code will do: proving that it was set up. */
  recovery?: boolean;
}): React.ReactElement {
  const t = useT();
  const [recovery, setRecovery] = useState(false);
  return (
    <View>
      <AuthField
        // A pad already on screen does not change its keys; a new field does.
        key={recovery ? 'recovery' : 'app'}
        label={t(recovery ? 'twoFactor.recoveryCode' : 'twoFactor.code')}
        icon="shield"
        value={value}
        onChange={(text) => onChange(asciiDigits(text))}
        inputProps={{
          autoFocus: autoFocus || recovery,
          autoCorrect: false,
          autoCapitalize: recovery ? 'characters' : 'none',
          autoComplete: recovery ? 'off' : 'one-time-code',
          keyboardType: recovery ? 'default' : 'number-pad',
          maxLength: recovery ? 24 : 6,
        }}
      />
      {offered ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            onChange('');
            setRecovery(!recovery);
          }}
          style={({ pressed }) => [styles.other, pressed ? { opacity: 0.6 } : null]}
        >
          <Text style={styles.otherText}>
            {t(recovery ? 'twoFactor.useApp' : 'twoFactor.useRecovery')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.25),
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  first: { paddingTop: 0 },
  last: { borderBottomWidth: 0, paddingBottom: 0 },
  disc: {
    width: theme.control.md,
    height: theme.control.md,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: { flex: 1, minWidth: 0 },
  title: {
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    letterSpacing: -0.1,
  },
  detail: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    lineHeight: 18,
    marginTop: 2,
  },
  other: { alignSelf: 'flex-end', marginTop: -4, marginBottom: theme.spacing(1) },
  otherText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.accent,
    fontSize: theme.type.small,
  },
  sheet: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { paddingHorizontal: theme.spacing(2.5), paddingBottom: theme.spacing(1) },
  sheetTitle: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.heading + 2,
    letterSpacing: -0.5,
    marginBottom: theme.spacing(1),
  },
  sheetHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    lineHeight: 22,
    marginBottom: theme.spacing(2),
  },
}));
