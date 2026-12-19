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
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { Icon, type IconName } from './icons';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { theme, themedStyles } from '../lib/theme';
import { glow } from '../lib/surfaces';
import { Gloss, Sheen, usePress } from './ui';

/**
 * The sign-in screen's own pieces: the moving lights behind the mark, the sliding
 * Sign in / Create account switch, a field whose label rises out of the way,
 * the primary action, and a shake for a refused attempt.
 *
 * Motion here is either ambient and slow (the lights behind the mark), once
 * (the form rising as the screen opens) or answers the person (the switch sliding, a label rising, a field
 * shaking when the server says no). With reduce-motion on, everything is
 * simply in place.
 */

const native = Platform.OS !== 'web';

/**
 * The brand's stage at the top of the sign-in screen: soft lights in the
 * name's five colours drifting slowly behind the mark, like light moving
 * across glass. Each light is a radial gradient that fades to nothing at its
 * edge, so they blend instead of showing circles. Decoration only.
 *
 * The lights move on loops of different lengths, so the picture never
 * repeats exactly; with reduce-motion on they stay where they are.
 */
export function BrandStage({
  height,
  children,
}: {
  height: number;
  children: React.ReactNode;
}): React.ReactElement {
  const lights = [
    { colour: theme.colors.brandBlue, size: 320, x: -60, y: -40, dx: 60, dy: 40, period: 9000 },
    { colour: theme.colors.brandViolet, size: 280, x: 150, y: -70, dx: -50, dy: 50, period: 11000 },
    { colour: theme.colors.brandCoral, size: 240, x: 210, y: 120, dx: -70, dy: -30, period: 10000 },
    { colour: theme.colors.brandTeal, size: 260, x: -40, y: 150, dx: 70, dy: -40, period: 12500 },
    { colour: theme.colors.brandAmber, size: 180, x: 90, y: 60, dx: 40, dy: 40, period: 8000 },
  ];
  return (
    <View style={[styles.stage, { height }]}>
      {lights.map((light, index) => (
        <Light key={index} {...light} />
      ))}
      {children}
    </View>
  );
}

function Light({
  colour,
  size,
  x,
  y,
  dx,
  dy,
  period,
}: {
  colour: string;
  size: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  period: number;
}): React.ReactElement {
  const still = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(phase, {
          toValue: 1,
          duration: period,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
        Animated.timing(phase, {
          toValue: 0,
          duration: period,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: native,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, period, still]);
  const id = `light-${colour.replace('#', '')}`;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: size,
        height: size,
        transform: [
          { translateX: phase.interpolate({ inputRange: [0, 1], outputRange: [0, dx] }) },
          { translateY: phase.interpolate({ inputRange: [0, 1], outputRange: [0, dy] }) },
          { scale: phase.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] }) },
        ],
      }}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={colour} stopOpacity={0.55} />
            <Stop offset="0.55" stopColor={colour} stopOpacity={0.18} />
            <Stop offset="1" stopColor={colour} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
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
  const press = usePress(!off);
  return (
    <Animated.View
      style={[
        styles.actionOuter,
        off ? null : glow(theme.colors.accent),
        { transform: [{ scale: press.scale }] },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || busy, busy }}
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
        {off ? null : <Gloss />}
        {off ? null : <Sheen sweep={press.sweep} width={press.width} />}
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
  stage: { width: '100%', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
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
    ...(Platform.OS === 'web' ? ({ outlineWidth: 0, outlineStyle: 'none' } as object) : {}),
    fontFamily: theme.font.medium,
    color: theme.colors.text,
    fontSize: theme.type.body,
    paddingTop: 16,
    paddingBottom: 4,
    minHeight: 58,
  },
  actionOuter: { borderRadius: theme.radius.md, marginTop: theme.spacing(1) },
  action: {
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderBottomWidth: 2,
    borderBottomColor: 'rgba(0,0,0,0.14)',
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
