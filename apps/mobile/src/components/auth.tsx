import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as Gradient, Path, Stop } from 'react-native-svg';
import { Icon, type IconName } from './icons';
import { PressLight, usePress } from './press';
import { Lit } from './ui';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { theme, themedStyles } from '../lib/theme';

/**
 * The sign-in screen's own pieces: the mark drawn across the stage, a field
 * whose label rises out of the way, the primary action, and a shake for a
 * refused attempt.
 *
 * Motion here happens once (the mark drawing itself, the form rising) or
 * answers the person (a label rising, a field shaking when the server says
 * no). With reduce-motion on, everything is simply in place.
 */

const native = Platform.OS !== 'web';
const AnimatedPath = Animated.createAnimatedComponent(Path);

/** The G's stroke, the arrow's shaft: how long each is, for drawing it on. */
const G_LENGTH = 1540;
const ARROW_LENGTH = 380;

/**
 * The brand's stage: the mark itself, large, on its own ink — the G drawn in
 * one stroke through the name's colours, then its arrow leaving upwards. It
 * runs off the right of the screen; the name and the promise stand to its
 * left. Drawn once, when the screen opens.
 */
export function BrandStage({
  height,
  children,
}: {
  height: number;
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const draw = useRef(new Animated.Value(still ? 2 : 0)).current;
  useEffect(() => {
    if (still) {
      draw.setValue(2);
      return;
    }
    Animated.sequence([
      Animated.delay(120),
      Animated.timing(draw, {
        toValue: 1,
        duration: 1100,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: false,
      }),
      Animated.timing(draw, {
        toValue: 2,
        duration: 420,
        easing: Easing.out(Easing.back(1.6)),
        useNativeDriver: false,
      }),
    ]).start();
  }, [draw, still]);
  const size = Math.round(height * 1.12);
  return (
    <View style={[styles.stage, { height }]}>
      <LinearGradient
        colors={[theme.colors.inkLit, theme.colors.ink]}
        start={{ x: 0.7, y: 0 }}
        end={{ x: 0.2, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <Svg
        width={size}
        height={size}
        viewBox="0 0 1024 1024"
        style={{ position: 'absolute', right: -size * 0.35, top: -size * 0.06 }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Defs>
          <Gradient id="stageMark" x1="0.1" y1="0.9" x2="0.9" y2="0.1">
            <Stop offset="0" stopColor="#4F8CFF" />
            <Stop offset="0.38" stopColor="#A28BFF" />
            <Stop offset="0.72" stopColor="#FF6B6B" />
            <Stop offset="1" stopColor="#FFB84D" />
          </Gradient>
        </Defs>
        <AnimatedPath
          d="M676 348 A240 240 0 1 0 752 512 L560 512"
          fill="none"
          stroke="url(#stageMark)"
          strokeWidth={104}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={`${G_LENGTH} ${G_LENGTH}`}
          strokeDashoffset={draw.interpolate({
            inputRange: [0, 1, 2],
            outputRange: [G_LENGTH, 0, 0],
          })}
          opacity={draw.interpolate({ inputRange: [0, 0.02, 2], outputRange: [0, 1, 1] })}
        />
        <AnimatedPath
          d="M600 600 L812 300"
          fill="none"
          stroke="#2DD4BF"
          strokeWidth={68}
          strokeLinecap="round"
          strokeDasharray={`${ARROW_LENGTH} ${ARROW_LENGTH}`}
          strokeDashoffset={draw.interpolate({
            inputRange: [0, 1, 1.8, 2],
            outputRange: [ARROW_LENGTH, ARROW_LENGTH, 0, 0],
          })}
          opacity={draw.interpolate({ inputRange: [0, 1, 1.05, 2], outputRange: [0, 0, 1, 1] })}
        />
        <AnimatedPath
          d="M700 268 L842 258 L832 400 Z"
          fill="#2DD4BF"
          stroke="#2DD4BF"
          strokeWidth={28}
          strokeLinejoin="round"
          opacity={draw.interpolate({ inputRange: [0, 1.6, 2], outputRange: [0, 0, 1] })}
        />
      </Svg>
      {/* The ink again under the words, so they read whatever the mark does. */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(12, 17, 34, 0.9)', 'rgba(12, 17, 34, 0)']}
        start={{ x: 0, y: 1 }}
        end={{ x: 0.75, y: 0.25 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
}

/**
 * Rises into place from below once, as a sheet does: the form arriving after
 * the brand. With reduce-motion on it is simply there.
 */
export function RiseSheet({
  delay = 0,
  style,
  children,
}: {
  delay?: number;
  style?: React.ComponentProps<typeof View>['style'];
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const rise = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) return;
    Animated.spring(rise, {
      toValue: 1,
      delay,
      friction: 9,
      tension: 50,
      useNativeDriver: native,
    }).start();
  }, [rise, delay, still]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: rise.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
          transform: [
            { translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [220, 0] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * A field whose label sits inside it while it is empty and rises to its top
 * edge when it is typed in, so the box is never without its name. The edge
 * and the icon take the signal colour while it has the focus.
 */
export function AuthField({
  label,
  icon,
  value,
  onChange,
  secret = false,
  trailing,
  inputProps = {},
}: {
  label: string;
  icon: IconName;
  value: string;
  onChange: (value: string) => void;
  secret?: boolean;
  /** Something at the field's right end: the show/hide eye. */
  trailing?: React.ReactNode;
  inputProps?: Partial<React.ComponentProps<typeof TextInput>>;
}): React.ReactElement {
  const still = useReducedMotion();
  const [focused, setFocused] = useState(false);
  const raised = focused || value !== '';
  const lift = useRef(new Animated.Value(raised ? 1 : 0)).current;
  useEffect(() => {
    if (still) {
      lift.setValue(raised ? 1 : 0);
      return;
    }
    Animated.timing(lift, {
      toValue: raised ? 1 : 0,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: native,
    }).start();
  }, [raised, lift, still]);

  return (
    <View style={[styles.field, focused ? styles.fieldFocused : null]}>
      <Icon name={icon} color={focused ? theme.colors.accent : theme.colors.textFaint} size={18} />
      <View style={styles.fieldBody}>
        <Animated.Text
          pointerEvents="none"
          numberOfLines={1}
          style={[
            styles.fieldLabel,
            focused ? { color: theme.colors.accent } : null,
            {
              transform: [
                { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [0, -12] }) },
                { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [1, 0.78] }) },
              ],
              transformOrigin: 'left',
            },
          ]}
        >
          {label}
        </Animated.Text>
        <TextInput
          style={styles.fieldInput}
          value={value}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          accessibilityLabel={label}
          secureTextEntry={secret}
          selectionColor={theme.colors.accent}
          {...inputProps}
        />
      </View>
      {trailing ?? null}
    </View>
  );
}

/**
 * The screen's main action: the signal colour, full width. While it works a
 * bar runs along its foot instead of the label vanishing into a spinner alone.
 */
export function ActionButton({
  label,
  onPress,
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  disabled?: boolean;
}): React.ReactElement {
  const still = useReducedMotion();
  const run = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!busy || still) return;
    run.setValue(0);
    const loop = Animated.loop(
      Animated.timing(run, {
        toValue: 1,
        duration: 1100,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: native,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [busy, run, still]);
  const off = disabled && !busy;
  const press = usePress();
  return (
    <Animated.View style={[styles.actionOuter, { transform: [{ scale: press.scale }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || busy, busy }}
        accessibilityLabel={label}
        disabled={disabled || busy}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={(event) => {
          setWidth(event.nativeEvent.layout.width);
          press.onLayout(event);
        }}
        style={[styles.action, off ? styles.actionOff : null]}
      >
        {off ? null : <Lit />}
        <PressLight press={press} />
        {busy && still ? (
          <ActivityIndicator color={theme.colors.onAccent} />
        ) : (
          // Not the touch's target: the light spreads from where the button was pressed.
          <View pointerEvents="none">
            <Text style={[styles.actionLabel, off ? styles.actionLabelOff : null]}>{label}</Text>
          </View>
        )}
        {busy && !still && width > 0 ? (
          <Animated.View
            style={[
              styles.actionRun,
              {
                width: width * 0.35,
                transform: [
                  {
                    translateX: run.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-width * 0.35, width],
                    }),
                  },
                ],
              },
            ]}
          />
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/**
 * Shakes its contents once each time `signal` changes to something new — a
 * refused sign-in — so the eye goes to the message. Still with reduce-motion.
 */
export function Shake({
  signal,
  children,
}: {
  signal: string | null;
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const offset = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (signal === null || still) return;
    offset.setValue(0);
    Animated.sequence(
      [10, -8, 6, -4, 0].map((toValue) =>
        Animated.timing(offset, { toValue, duration: 55, useNativeDriver: native }),
      ),
    ).start();
  }, [signal, offset, still]);
  return <Animated.View style={{ transform: [{ translateX: offset }] }}>{children}</Animated.View>;
}

const styles = themedStyles(() => ({
  stage: {
    width: '100%',
    overflow: 'hidden',
    justifyContent: 'flex-end',
    backgroundColor: theme.colors.ink,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    minHeight: 58,
    paddingHorizontal: theme.spacing(2),
    marginBottom: theme.spacing(1.25),
    backgroundColor: theme.colors.surfaceRaised,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  fieldFocused: { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface },
  fieldBody: { flex: 1, justifyContent: 'center', minHeight: 58 },
  fieldLabel: {
    position: 'absolute',
    left: 0,
    right: 0,
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  fieldInput: {
    // The box draws the focus; the browser's own outline would draw a second.
    ...(Platform.OS === 'web' ? ({ outlineWidth: 0, outlineStyle: 'none' } as object) : {}),
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    paddingTop: 16,
    paddingBottom: 4,
    minHeight: 58,
  },
  actionOuter: { borderRadius: theme.radius.md, marginTop: theme.spacing(1) },
  action: {
    minHeight: 58,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  actionOff: { backgroundColor: theme.colors.surfaceRaised },
  actionLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.onAccent,
    fontSize: theme.type.title,
    letterSpacing: -0.2,
  },
  actionLabelOff: { color: theme.colors.textFaint },
  actionRun: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    height: 3,
    borderRadius: 2,
    backgroundColor: theme.colors.onAccent,
    opacity: 0.55,
  },
}));
