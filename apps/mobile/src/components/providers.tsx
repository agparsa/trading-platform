import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Path } from 'react-native-svg';
import type { ExternalProvider, ExternalProvidersResponse } from '@tp/shared-types';
import { Entrance } from './motion';
import { PressLight, usePress } from './press';
import { PROVIDER_NAMES, leaveFor } from '../lib/external-sign-in';
import { useT } from '../lib/i18n';
import { PROVIDER_MARKS } from '../lib/provider-marks';
import { useSession } from '../lib/session';
import { currentScheme, theme, themedStyles, withAlpha } from '../lib/theme';

/**
 * The fill, edge and words Google publishes for its button, by day and by
 * night. The three share them, so none looks like the one we would rather you
 * pressed. Values and not the theme's, because they are not ours; the web's
 * `.tp-provider` holds the same six.
 */
const DAY = { fill: '#FFFFFF', edge: '#747775', ink: '#1F1F1F' };
const NIGHT = { fill: '#131314', edge: '#8E918F', ink: '#E3E3E3' };
const face = () => (currentScheme() === 'light' ? DAY : NIGHT);

/** A provider's own mark, as it publishes it. Beside its name or on its button, never alone in text. */
export function ProviderMark({
  provider,
  size = 20,
  ink,
}: {
  provider: ExternalProvider;
  size?: number;
  /** What a mark of one colour is drawn in. Facebook's is always its own. */
  ink: string;
}): React.ReactElement {
  const mark = PROVIDER_MARKS[provider];
  return (
    <Svg
      width={size}
      height={size}
      viewBox={mark.viewBox}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {mark.paths.map((path) => (
        <Path
          key={path.d}
          d={path.d}
          fill={path.fill ?? (provider === 'facebook' ? '#0866FF' : ink)}
        />
      ))}
    </Svg>
  );
}

/**
 * The other ways in, under the form: one button for each provider this
 * deployment has keys for, and nothing at all when it has none.
 *
 * One has room for its words. Two or three stand side by side as their marks
 * alone, which is how each of them allows a button without words, and say the
 * words to whoever cannot see them.
 */
export function ProviderButtons({
  onError,
}: {
  onError: (caught: unknown | null) => void;
}): React.ReactElement | null {
  const t = useT();
  const { api } = useSession();
  const router = useRouter();
  const [offered, setOffered] = useState<readonly ExternalProvider[]>([]);
  const [leaving, setLeaving] = useState<ExternalProvider | null>(null);
  const here = useRef(true);

  useEffect(() => {
    here.current = true;
    void api
      .get<ExternalProvidersResponse>('/auth/external/providers')
      .then((answer) => {
        if (here.current) setOffered(answer.providers);
      })
      // The form above works without them.
      .catch(() => undefined);
    return () => {
      here.current = false;
    };
  }, [api]);

  if (offered.length === 0) return null;

  const go = (provider: ExternalProvider) => {
    onError(null);
    setLeaving(provider);
    leaveFor(api, provider, 'sign-in')
      .then((returned) => {
        if (returned !== null) router.push({ pathname: '/auth/external', params: returned });
      })
      .catch((caught: unknown) => onError(caught))
      .finally(() => {
        if (here.current) setLeaving(null);
      });
  };

  return (
    <Entrance distance={8}>
      <View style={styles.or}>
        <View style={styles.rule} />
        <Text style={styles.orText}>{t('login.or')}</Text>
        <View style={styles.rule} />
      </View>
      <View style={styles.row}>
        {offered.map((provider) => (
          <ProviderButton
            key={provider}
            provider={provider}
            alone={offered.length === 1}
            busy={leaving === provider}
            disabled={leaving !== null}
            onPress={() => go(provider)}
          />
        ))}
      </View>
    </Entrance>
  );
}

function ProviderButton({
  provider,
  alone,
  busy,
  disabled,
  onPress,
}: {
  provider: ExternalProvider;
  alone: boolean;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}): React.ReactElement {
  const t = useT();
  const press = usePress();
  const words = t('login.continueWith', { provider: PROVIDER_NAMES[provider] });
  const { fill, edge, ink } = face();
  return (
    <Animated.View style={{ flex: 1, transform: [{ scale: press.scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={words}
        accessibilityState={{ disabled, busy }}
        disabled={disabled}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={press.onLayout}
        style={[
          styles.button,
          { backgroundColor: fill, borderColor: edge, opacity: disabled && !busy ? 0.5 : 1 },
        ]}
      >
        <PressLight press={press} colour={withAlpha(ink, 0.1)} />
        <View pointerEvents="none" style={[styles.inner, busy ? { opacity: 0.55 } : null]}>
          <ProviderMark provider={provider} ink={ink} />
          {alone ? <Text style={[styles.words, { color: ink }]}>{words}</Text> : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = themedStyles(() => ({
  or: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    marginTop: theme.spacing(2.5),
    marginBottom: theme.spacing(2),
  },
  rule: { flex: 1, height: 1, backgroundColor: theme.colors.border },
  orText: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
  },
  row: { flexDirection: 'row', gap: theme.spacing(1.25) },
  button: {
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing(1.5),
    overflow: 'hidden',
  },
  inner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1.25) },
  words: { fontFamily: theme.font.semibold, fontSize: theme.type.body },
}));
