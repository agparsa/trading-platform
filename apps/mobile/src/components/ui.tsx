import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { EmptyArtwork, type EmptyArt } from './empty-art';
import { InstrumentArt } from './instrument-art';
import { Icon, type IconName } from './icons';
import { PnlText } from './pnl-text';
import { PressLight, usePress } from './press';
import { RingLoader } from './ring';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { groupDigits } from '../lib/format';
import { splitPips } from '../lib/price';
import { box, boxTitle, field, fieldLabel, raised, sunken } from '../lib/surfaces';
import { theme, themedStyles, withAlpha } from '../lib/theme';
import { typedNumber } from '../lib/typed-number';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';

/**
 * The pieces every screen is built from (docs/uiux.md §4l).
 *
 * Controls are flat and full of their own colour; what gives them life is the
 * press — a little give, and light spreading from the thumb (`press.tsx`).
 * Prices are in tabular figures, buy is green and sell red, and one blue
 * signal says what can be pressed. Twenty screens share this, which is when a
 * kit earns its keep.
 */

export function Screen({
  children,
  flush = false,
}: {
  children: React.ReactNode;
  /** For a list that is the sheet itself: white by day, edge to edge. */
  flush?: boolean;
}): React.ReactElement {
  return <View style={[styles.screen, flush ? styles.screenFlush : null]}>{children}</View>;
}

export function Card({
  title,
  action,
  children,
}: {
  title?: string;
  /** Something small on the title's line: a link, a count. */
  action?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <View style={styles.card}>
      {title === undefined ? null : (
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>{title}</Text>
          {action ?? null}
        </View>
      )}
      {children}
    </View>
  );
}

/**
 * An instrument's mark: a disc in its family's colour with a short glyph.
 * Decoration for the eye — the code beside it is what is read aloud.
 */
export function InstrumentBadge({
  code,
  size = 36,
}: {
  code: string;
  size?: number;
}): React.ReactElement {
  // Drawn flags and struck coins, the same as the web's; see instrument-art.tsx.
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      <InstrumentArt code={code} size={size} />
    </View>
  );
}

/**
 * A price's digits as a trading screen draws them: the pips large, the rest
 * smaller, the fractional pip smallest. Nested in the caller's Text, so it
 * takes the caller's colour.
 */
export function PipDigits({
  price,
  precision,
  compact = false,
}: {
  price: string;
  precision?: number | undefined;
  compact?: boolean;
}): React.ReactElement {
  const { head, pips, tail } = splitPips(price, precision);
  return (
    <>
      <Text style={compact ? styles.pipHeadCompact : styles.pipHead}>{head}</Text>
      <Text style={compact ? styles.pipBigCompact : styles.pipBig}>{pips}</Text>
      {tail === '' ? null : (
        <Text style={compact ? styles.pipTailCompact : styles.pipTail}>{tail}</Text>
      )}
    </>
  );
}

/** A small filter or choice, pill-shaped; the chosen one fills with the text's colour. */
export function Chip({
  label,
  active = false,
  onPress,
  icon,
  accessibilityLabel,
  figures = false,
  style,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  icon?: IconName;
  accessibilityLabel?: string;
  /** The label is a figure — a lot size — and is set in the figures' face. */
  figures?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const ink = active ? theme.colors.background : theme.colors.textMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        active ? styles.chipActive : null,
        pressed ? styles.chipPressed : null,
        style,
      ]}
    >
      {icon === undefined ? null : <Icon name={icon} color={ink} size={15} />}
      <Text style={[styles.chipLabel, figures ? styles.chipFigures : null, { color: ink }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A side as a small coloured tag: BUY 0.10, SELL 1.00. */
export function SideTag({
  side,
  label,
}: {
  side: 'BUY' | 'SELL';
  label: string;
}): React.ReactElement {
  const buy = side === 'BUY';
  return (
    <View
      style={[
        styles.sideTag,
        { backgroundColor: buy ? theme.colors.buyTint : theme.colors.sellTint },
      ]}
    >
      <Text
        style={[
          styles.sideTagLabel,
          { color: buy ? theme.colors.positive : theme.colors.negative },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * A labelled figure.
 *
 * `writingDirection` is pinned left-to-right on the value. A price is a number
 * in every locale, and mirroring `-1,204.50` under an RTL layout produces
 * something that is not a number.
 */
export function Figure({
  label,
  value,
  signed = false,
  text = false,
  last = false,
}: {
  label: string;
  value: string;
  signed?: boolean;
  /** Words, a name or an address rather than a figure: the text face, not regrouped. */
  text?: boolean;
  /** The last of its group draws no rule under itself. */
  last?: boolean;
}): React.ReactElement {
  return (
    <View style={[styles.figure, last ? styles.figureLast : null]}>
      <Text style={styles.figureLabel}>{label}</Text>
      {signed ? (
        <PnlText value={/\d/.test(value) ? value : null} style={styles.figureValue} />
      ) : text ? (
        <Text style={[styles.figureValue, styles.figureText]}>{value}</Text>
      ) : (
        <Text style={[styles.figureValue, { writingDirection: NUMERIC_DIRECTION }]}>
          {groupDigits(value)}
        </Text>
      )}
    </View>
  );
}

export type ButtonVariant =
  'primary' | 'buy' | 'sell' | 'danger' | 'secondary' | 'quiet' | 'outline';

/**
 * The app's one button.
 *
 * Every press in the app that is not a price or a tab is one of these, so they
 * all share a height, a corner, a weight of label and a way of answering a
 * press. Filled variants carry their meaning in colour: primary is the signal,
 * buy is green, sell and danger red. Secondary (and its old name, quiet) is a
 * neutral box; outline is an edge only.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  busy = false,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** md is the 52-point default; sm (44) sits inside rows and sheets. */
  size?: 'md' | 'sm';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const filled =
    variant === 'primary' || variant === 'buy' || variant === 'sell' || variant === 'danger';
  const lit = filled && !disabled;
  const background =
    variant === 'buy'
      ? theme.colors.positive
      : variant === 'sell' || variant === 'danger'
        ? theme.colors.negative
        : variant === 'primary'
          ? theme.colors.accent
          : variant === 'outline'
            ? 'transparent'
            : theme.colors.surfaceRaised;
  const ink =
    disabled && filled
      ? theme.colors.textFaint
      : variant === 'primary'
        ? theme.colors.onAccent
        : filled
          ? theme.colors.onSide
          : theme.colors.text;
  const press = usePress();

  return (
    <Animated.View
      style={[styles.buttonOuter, { transform: [{ scale: press.scale }] }, style ?? null]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || busy, busy }}
        accessibilityLabel={label}
        disabled={disabled || busy}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={press.onLayout}
        style={[
          styles.button,
          size === 'sm' ? styles.buttonSm : null,
          variant === 'outline' ? styles.buttonEdge : null,
          {
            // A filled button that cannot be pressed goes neutral rather than
            // faded: a dimmed blue or green reads as a colour, not as "off".
            backgroundColor: disabled && filled ? theme.colors.surfaceRaised : background,
            opacity: disabled && !filled ? 0.45 : 1,
          },
        ]}
      >
        {lit ? <Lit /> : null}
        <PressLight
          press={press}
          {...(filled ? {} : { colour: withAlpha(theme.colors.text, 0.08) })}
        />
        <View pointerEvents="none" style={styles.buttonInner}>
          {busy ? (
            <Dots colour={ink} />
          ) : (
            <>
              {icon === undefined ? null : <Icon name={icon} color={ink} size={18} />}
              <Text
                style={[
                  styles.buttonLabel,
                  size === 'sm' ? styles.buttonLabelSm : null,
                  { color: ink },
                ]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </>
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

/** Light falling across a filled control from its upper left: its only depth. */
export function Lit(): React.ReactElement {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(255,255,255,0.14)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0.08)']}
      locations={[0, 0.5, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={StyleSheet.absoluteFill}
    />
  );
}

/** How lit each dot is at each beat; the last beat is the first again. */
const DOT_BEATS = [
  [1, 0.35, 0.35, 1],
  [0.35, 1, 0.35, 0.35],
  [0.35, 0.35, 1, 0.35],
];

/** Working: three dots taking turns, in the ink of the control they sit in. */
export function Dots({ colour }: { colour: string }): React.ReactElement {
  const still = useReducedMotion();
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(beat, {
        toValue: 3,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: NATIVE,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [beat, still]);
  return (
    <View style={styles.dots} accessibilityElementsHidden>
      {DOT_BEATS.map((beats, index) => (
        <Animated.View
          key={index}
          style={[
            styles.dot,
            {
              backgroundColor: colour,
              opacity: still
                ? 1
                : beat.interpolate({ inputRange: [0, 1, 2, 3], outputRange: beats }),
            },
          ]}
        />
      ))}
    </View>
  );
}

/**
 * The app's one text field: a label above, the box, and an optional line
 * under it. The box takes the signal's edge while it has the focus, so the
 * field being typed in is never in doubt.
 */
export function Input({
  label,
  value,
  onChange,
  placeholder,
  keyboard,
  hint,
  hintTone,
  footer,
  lines = 1,
  style,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  keyboard?: 'decimal-pad' | 'default';
  hint?: string | undefined;
  hintTone?: 'loss' | 'profit';
  /** Something under the hint: an estimate, a warning. */
  footer?: React.ReactNode;
  /** More than one for words that run on: where to pay, a note. */
  lines?: number;
  style?: StyleProp<ViewStyle>;
}): React.ReactElement {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.inputWrap, style ?? null]}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput
        style={[
          styles.input,
          lines > 1 ? [styles.inputLines, { height: 26 + lines * 22 }] : null,
          focused ? styles.inputFocused : null,
        ]}
        multiline={lines > 1}
        value={value}
        onChangeText={(text) => onChange(keyboard === 'decimal-pad' ? typedNumber(text) : text)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={keyboard ?? 'default'}
        accessibilityLabel={label}
        placeholder={placeholder ?? ''}
        placeholderTextColor={theme.colors.textFaint}
        selectionColor={theme.colors.accent}
      />
      {hint === undefined ? null : (
        <Text
          style={[
            styles.inputHint,
            hintTone === 'loss'
              ? { color: theme.colors.negative }
              : hintTone === 'profit'
                ? { color: theme.colors.profit }
                : null,
          ]}
        >
          {hint}
        </Text>
      )}
      {footer ?? null}
    </View>
  );
}

/** A switch that slides: the signal's colour when it is on, amber when it arms something. */
export function Toggle({
  value,
  onChange,
  label,
  disabled = false,
  caution = false,
}: {
  value: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
  caution?: boolean;
}): React.ReactElement {
  const still = useReducedMotion();
  const at = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    if (still) {
      at.setValue(value ? 1 : 0);
      return;
    }
    Animated.spring(at, {
      toValue: value ? 1 : 0,
      friction: 8,
      tension: 120,
      useNativeDriver: NATIVE,
    }).start();
  }, [at, still, value]);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onChange(!value)}
      style={[
        styles.toggle,
        value ? { backgroundColor: caution ? theme.colors.warning : theme.colors.accent } : null,
        disabled ? { opacity: 0.45 } : null,
      ]}
    >
      <Animated.View
        style={[
          styles.toggleThumb,
          {
            transform: [
              { translateX: at.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) },
            ],
          },
        ]}
      />
    </Pressable>
  );
}

export function Empty({
  message,
  icon,
  art,
  hint,
  action,
  loading = false,
}: {
  message: string;
  /** A glyph above the message, for an empty list that is a state rather than a wait. */
  icon?: IconName;
  /** A drawing of what would be here, in place of the glyph (`EmptyArtwork`). */
  art?: EmptyArt;
  /** A sentence under it: what would fill this. */
  hint?: string;
  /** The step that would fill it. */
  action?: { label: string; onPress: () => void };
  /** Still on its way: the mark's ring turns above the message. */
  loading?: boolean;
}): React.ReactElement {
  return (
    <View style={styles.empty}>
      {loading ? (
        <RingLoader size={40} />
      ) : art !== undefined ? (
        <View style={{ marginBottom: theme.spacing(1) }}>
          <EmptyArtwork art={art} />
        </View>
      ) : icon === undefined ? null : (
        <View style={styles.emptyIcon}>
          <Icon name={icon} size={26} color={theme.colors.accent} />
        </View>
      )}
      <Text
        style={[
          styles.emptyText,
          icon === undefined && art === undefined ? null : styles.emptyTitle,
        ]}
      >
        {message}
      </Text>
      {hint === undefined ? null : <Text style={styles.emptyHint}>{hint}</Text>}
      {action === undefined ? null : (
        <View style={{ alignSelf: 'center', minWidth: 180 }}>
          <Button label={action.label} onPress={action.onPress} size="sm" />
        </View>
      )}
    </View>
  );
}

/**
 * Rows on their way: the shape of a list, breathing, so the screen does not
 * jump when it arrives. Said aloud as "Loading"; the shapes are not.
 */
export function SkeletonRows({
  rows = 6,
  label,
}: {
  rows?: number;
  label: string;
}): React.ReactElement {
  const still = useReducedMotion();
  const breath = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (still) return;
    const step = (toValue: number) =>
      Animated.timing(breath, {
        toValue,
        duration: 700,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: NATIVE,
      });
    const loop = Animated.loop(Animated.sequence([step(0.45), step(1)]));
    loop.start();
    return () => loop.stop();
  }, [breath, still]);
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={{ opacity: breath }}
    >
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={styles.bone}>
          <View style={styles.boneDisc} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[styles.boneBar, { width: index % 2 === 0 ? '46%' : '36%' }]} />
            <View style={[styles.boneBar, styles.boneThin, { width: '58%' }]} />
          </View>
          <View style={[styles.boneBar, { width: 72, height: 18 }]} />
        </View>
      ))}
    </Animated.View>
  );
}

export function ErrorNote({ message }: { message: string }): React.ReactElement {
  return (
    <View style={styles.error} accessibilityRole="alert">
      {/* Stated, not swallowed. A screen that silently shows nothing when a
          request fails is one a trader cannot tell from an empty account. */}
      <Text style={styles.errorMark}>!</Text>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

/**
 * Choices side by side, one active — Positions | Orders, Sign in | Register.
 * The block slides under the chosen one. `ink` is the same on a stage.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ink = false,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  ink?: boolean;
}): React.ReactElement {
  const still = useReducedMotion();
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [width, setWidth] = useState(0);
  const at = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    if (still) {
      at.setValue(index);
      return;
    }
    Animated.spring(at, {
      toValue: index,
      friction: 9,
      tension: 140,
      useNativeDriver: NATIVE,
    }).start();
  }, [at, index, still]);

  const count = options.length;
  const slot = count === 0 || width === 0 ? 0 : (width - 8) / count;
  return (
    <View
      style={[styles.segmented, ink ? styles.segmentedInk : null]}
      accessibilityRole="tablist"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {slot <= 0 ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segmentThumb,
            ink ? styles.segmentThumbInk : null,
            {
              width: slot,
              transform: [
                {
                  translateX:
                    count < 2
                      ? 0
                      : at.interpolate({
                          inputRange: options.map((_, i) => i),
                          outputRange: options.map((_, i) => i * slot),
                        }),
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
            style={styles.segment}
          >
            <Text
              style={[
                styles.segmentLabel,
                ink ? styles.segmentLabelInk : null,
                active ? (ink ? styles.segmentLabelInkOn : styles.segmentLabelActive) : null,
              ]}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = themedStyles(() => ({
  segmented: {
    ...sunken(),
    flexDirection: 'row',
    padding: 4,
    backgroundColor: theme.colors.surfaceRaised,
  },
  segmentedInk: { backgroundColor: theme.colors.inkRaised },
  segmentThumb: {
    ...raised(),
    borderRadius: theme.radius.sm,
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
  },
  segmentThumbInk: { backgroundColor: theme.colors.inkText, boxShadow: undefined },
  segment: {
    flex: 1,
    minHeight: theme.control.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  segmentLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
  },
  segmentLabelActive: { color: theme.colors.text },
  segmentLabelInk: { color: theme.colors.inkMuted },
  segmentLabelInkOn: { color: theme.colors.ink },

  screen: {
    flex: 1,
    backgroundColor: theme.colors.background,
    paddingHorizontal: theme.spacing(2),
  },
  screenFlush: { backgroundColor: theme.colors.surface, paddingHorizontal: 0 },
  card: {
    ...box(),
    padding: theme.spacing(2),
    marginBottom: theme.spacing(1.5),
  },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing(1),
  },
  cardTitle: boxTitle(),

  figure: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.25),
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  figureLast: { borderBottomWidth: 0, paddingBottom: 0 },
  figureLabel: {
    flexShrink: 0,
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
  },
  figureValue: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    // A long value — an email address — wraps under itself, never over its label.
    flexShrink: 1,
    textAlign: 'right',
  },
  figureText: { fontFamily: theme.font.semibold, fontSize: theme.type.small + 1 },

  buttonOuter: { marginTop: theme.spacing(1) },
  button: {
    // 52pt: comfortably above the smallest target a thumb hits reliably, and
    // the one thing worth being strict about where a mistap places an order.
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing(2.5),
    overflow: 'hidden',
  },
  buttonSm: { minHeight: theme.control.md, paddingHorizontal: theme.spacing(2) },
  buttonEdge: { borderWidth: 1.5, borderColor: theme.colors.borderStrong },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  buttonLabel: {
    fontFamily: theme.font.bold,
    fontSize: theme.type.body + 1,
    letterSpacing: -0.1,
  },
  buttonLabelSm: { fontFamily: theme.font.semibold, fontSize: theme.type.small + 1 },
  dots: { flexDirection: 'row', gap: 6, height: 20, alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4 },

  inputWrap: { marginBottom: theme.spacing(1.5) },
  inputLabel: fieldLabel(),
  input: field(),
  /** Words over several lines start at the top and are set as words, not figures. */
  inputLines: {
    paddingTop: theme.spacing(1.25),
    textAlignVertical: 'top',
    fontFamily: theme.font.medium,
    fontSize: theme.type.body,
    lineHeight: 22,
  },
  inputFocused: {
    borderColor: theme.colors.focus,
    backgroundColor: theme.colors.surface,
  },
  inputHint: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },

  toggle: {
    width: 48,
    height: 28,
    borderRadius: theme.radius.pill,
    padding: 3,
    backgroundColor: theme.colors.borderStrong,
  },
  toggleThumb: {
    width: 22,
    height: 22,
    borderRadius: theme.radius.pill,
    backgroundColor: '#FFFFFF',
    boxShadow: '0px 1px 3px rgba(12,17,34,0.28)',
  },

  pipHead: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  pipBig: { fontFamily: theme.font.monoHeavy, fontSize: 26 },
  pipTail: { fontFamily: theme.font.monoBold, fontSize: theme.type.small },
  pipHeadCompact: { fontFamily: theme.font.monoBold, fontSize: theme.type.label },
  pipBigCompact: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  pipTailCompact: { fontFamily: theme.font.monoBold, fontSize: theme.type.caption },

  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: theme.spacing(1.75),
    minHeight: theme.control.sm,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
  },
  chipActive: { backgroundColor: theme.colors.text },
  chipPressed: { transform: [{ scale: 0.95 }] },
  chipLabel: { fontFamily: theme.font.semibold, fontSize: theme.type.small },
  chipFigures: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },

  sideTag: { borderRadius: theme.radius.xs, paddingHorizontal: 6, paddingVertical: 2 },
  sideTagLabel: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.label },

  empty: { padding: theme.spacing(5), alignItems: 'center', gap: theme.spacing(1) },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing(0.5),
  },
  emptyTitle: {
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.title,
  },
  emptyHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 270,
  },
  emptyText: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    textAlign: 'center',
    lineHeight: 22,
  },

  bone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingHorizontal: theme.spacing(2),
    paddingVertical: theme.spacing(1.75),
  },
  boneDisc: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surfaceRaised,
  },
  boneBar: { height: 14, borderRadius: 4, backgroundColor: theme.colors.surfaceRaised },
  boneThin: { height: 10 },

  error: {
    flexDirection: 'row',
    gap: theme.spacing(1.25),
    backgroundColor: theme.colors.sellTint,
    borderRadius: theme.radius.md,
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  errorMark: {
    width: 20,
    height: 20,
    borderRadius: theme.radius.pill,
    overflow: 'hidden',
    backgroundColor: theme.colors.negative,
    color: theme.colors.onSide,
    fontFamily: theme.font.heavy,
    fontSize: theme.type.small,
    lineHeight: 20,
    textAlign: 'center',
  },
  errorText: {
    flex: 1,
    fontFamily: theme.font.medium,
    color: theme.colors.negative,
    fontSize: theme.type.small + 1,
    lineHeight: 20,
  },
}));
