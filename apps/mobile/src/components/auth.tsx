import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, G, Line } from 'react-native-svg';
import { Icon, type IconName } from './icons';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { theme, themedStyles } from '../lib/theme';

/**
 * The sign-in screen's own pieces: the dial around the mark, the sliding
 * Sign in / Create account switch, a field whose label rises out of the way,
 * the primary action, and a shake for a refused attempt.
 *
 * Motion here either happens once (the dial drawing itself as the screen
 * opens) or answers the person (the switch sliding, a label rising, a field
 * shaking when the server says no). With reduce-motion on, everything is
 * simply in place.
 */

const native = Platform.OS !== 'web';
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * An instrument's bezel around the mark: sixty ticks, every fifth longer, and
 * an arc of the signal colour that sweeps round as the screen opens. A slow
 * scan line turns inside it afterwards. Decoration only — it shows no figure.
 */
export function InstrumentDial({
  size = 220,
  children,
}: {
  size?: number;
  children: React.ReactNode;
}): React.ReactElement {
  const still = useReducedMotion();
  const sweep = useRef(new Animated.Value(still ? 1 : 0)).current;
  const turn = useRef(new Animated.Value(0)).current;
  const centre = size / 2;
  const arcRadius = centre - 6;
  const circumference = 2 * Math.PI * arcRadius;
  // Three quarters of the way round: an instrument's scale, not a full ring.
  const arcLength = circumference * 0.75;

  useEffect(() => {
    if (still) return;
    Animated.timing(sweep, {
      toValue: 1,
      duration: 1400,
      delay: 150,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    const spin = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: 9000,
        easing: Easing.linear,
        useNativeDriver: native,
      }),
    );
    spin.start();
    return () => spin.stop();
  }, [sweep, turn, still]);

  const ticks = Array.from({ length: 60 }, (_, index) => {
    const angle = (index / 60) * 2 * Math.PI;
    const major = index % 5 === 0;
    const outer = centre - 14;
    const inner = outer - (major ? 10 : 5);
    return (
      <Line
        key={index}
        x1={centre + Math.cos(angle) * inner}
        y1={centre + Math.sin(angle) * inner}
        x2={centre + Math.cos(angle) * outer}
        y2={centre + Math.sin(angle) * outer}
        stroke={major ? theme.colors.borderStrong : theme.colors.border}
        strokeWidth={major ? 2 : 1}
        strokeLinecap="round"
      />
    );
  });

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <G>{ticks}</G>
        {/* The scale's track, then the signal arc drawn along it. */}
        <Circle
          cx={centre}
          cy={centre}
          r={arcRadius}
          stroke={theme.colors.border}
          strokeWidth={3}
          fill="none"
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeLinecap="round"
          rotation={135}
          origin={`${centre}, ${centre}`}
        />
        <AnimatedCircle
          cx={centre}
          cy={centre}
          r={arcRadius}
          stroke={theme.colors.accent}
          strokeWidth={3}
          fill="none"
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeDashoffset={sweep.interpolate({
            inputRange: [0, 1],
            outputRange: [arcLength, arcLength * 0.28],
          })}
          strokeLinecap="round"
          rotation={135}
          origin={`${centre}, ${centre}`}
        />
      </Svg>
      {still ? null : (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            width: size - 52,
            height: size - 52,
            transform: [
              { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) },
            ],
          }}
        >
          <View style={styles.scan} />
        </Animated.View>
      )}
      {children}
    </View>
  );
}

/**
 * Two choices with a lit block that slides to the chosen one, rather than a
 * segment that swaps colour: the switch shows where it went.
 */
export function SlideTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly [{ value: T; label: string }, { value: T; label: string }];
  value: T;
  onChange: (value: T) => void;
}): React.ReactElement {
  const still = useReducedMotion();
  const [width, setWidth] = useState(0);
  const index = options.findIndex((option) => option.value === value);
  const position = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    if (still) {
      position.setValue(index);
      return;
    }
    Animated.spring(position, {
      toValue: index,
      friction: 9,
      tension: 90,
      useNativeDriver: native,
    }).start();
  }, [index, position, still]);
  const half = width / 2;
  return (
    <View
      style={styles.tabs}
      accessibilityRole="tablist"
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width - 8)}
    >
      {width === 0 ? null : (
        <Animated.View
          style={[
            styles.tabLight,
            {
              width: half,
              transform: [
                {
                  translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, half] }),
                },
              ],
            },
          ]}
        />
      )}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={styles.tab}
          >
            <Text style={[styles.tabLabel, active ? styles.tabLabelActive : null]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={({ pressed }) => [
        styles.action,
        off ? styles.actionOff : null,
        { transform: [{ scale: pressed && !off ? 0.98 : 1 }], opacity: pressed ? 0.9 : 1 },
      ]}
    >
      {busy && still ? (
        <ActivityIndicator color={theme.colors.onAccent} />
      ) : (
        <Text style={[styles.actionLabel, off ? styles.actionLabelOff : null]}>{label}</Text>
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
  scan: {
    position: 'absolute',
    top: 0,
    left: '50%',
    width: 2,
    height: '22%',
    marginLeft: -1,
    borderRadius: 1,
    backgroundColor: theme.colors.accent,
    opacity: 0.55,
  },
  tabs: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 4,
  },
  tabLight: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.accent,
  },
  tab: { flex: 1, minHeight: theme.control.md, alignItems: 'center', justifyContent: 'center' },
  tabLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  tabLabelActive: { fontFamily: theme.font.bold, color: theme.colors.text },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    minHeight: 58,
    paddingHorizontal: theme.spacing(1.5),
    marginBottom: theme.spacing(1.25),
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  fieldFocused: { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface },
  fieldBody: { flex: 1, justifyContent: 'center', minHeight: 58 },
  fieldLabel: {
    position: 'absolute',
    left: 0,
    right: 0,
    fontFamily: theme.font.medium,
    color: theme.colors.textFaint,
    fontSize: theme.type.body,
  },
  fieldInput: {
    // The box draws the focus; the browser's own outline would draw a second.
    ...(Platform.OS === 'web' ? ({ outlineWidth: 0 } as object) : {}),
    fontFamily: theme.font.medium,
    color: theme.colors.text,
    fontSize: theme.type.body,
    paddingTop: 16,
    paddingBottom: 4,
    minHeight: 58,
  },
  action: {
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: theme.spacing(1),
  },
  actionOff: {
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
  },
  actionLabel: {
    fontFamily: theme.font.bold,
    color: theme.colors.onAccent,
    fontSize: theme.type.body + 1,
    letterSpacing: 0.3,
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
