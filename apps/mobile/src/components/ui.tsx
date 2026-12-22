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
import { useRouter } from 'expo-router';
import { EmptyArtwork, type EmptyArt } from './empty-art';
import { InstrumentArt } from './instrument-art';
import { Icon, type IconName } from './icons';
import { useLocale } from '../lib/i18n';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { moved, theme, themedStyles, withAlpha } from '../lib/theme';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { PnlText } from './pnl-text';
import { splitPips } from '../lib/price';
import { groupDigits } from '../lib/format';
import { box, boxTitle, field, fieldLabel, glow, raised, sunken } from '../lib/surfaces';

const NATIVE = Platform.OS !== 'web';

/**
 * The pieces every screen is built from.
 *
 * The web terminal's look, on a phone: white cards on the grey desk by day,
 * ink-blue panels at night, hairline edges, prices in tabular figures, buy
 * green and sell red, one blue signal. Filled controls have depth — a light
 * along the top, a glow in their own colour, a press that gives and springs
 * back, and a sheen that runs across as the thumb lands — the web's
 * `.tp-btn`. Twenty screens share it, which is when a kit earns its keep.
 */

export function Screen({ children }: { children: React.ReactNode }): React.ReactElement {
  return <View style={styles.screen}>{children}</View>;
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
 * One side of the book as a tile: SELL at the bid, BUY at the ask, tinted in
 * the side's colour, the price in tabular figures. Pressing it opens that
 * side's ticket — it never sends an order by itself.
 */
export function PriceTile({
  side,
  label,
  price,
  onPress,
  accessibilityLabel,
  compact = false,
  armed = false,
  busy = false,
  precision,
}: {
  /** The instrument's decimals: the price is padded to them and its pips drawn large. */
  precision?: number | undefined;
  side: 'BUY' | 'SELL';
  label: string;
  price: string | null;
  /** Kept for callers that colour by the last move; the tile now works it out. */
  tone?: string;
  onPress: () => void;
  accessibilityLabel: string;
  compact?: boolean;
  /** One-tap is on: a press sends the order, so the tile says so. */
  armed?: boolean;
  /** An order from this tile is on its way; the tile waits. */
  busy?: boolean;
}): React.ReactElement {
  const buy = side === 'BUY';
  const still = useReducedMotion();
  const previous = useRef(price);
  const wash = useRef(new Animated.Value(0)).current;
  const [direction, setDirection] = useState<'up' | 'down' | null>(null);

  // Each new price: the digits take the colour of the move, and the tile
  // washes in it for a moment — the figure itself is never animated, only lit.
  useEffect(() => {
    const move = moved(previous.current, price);
    previous.current = price;
    if (move === null) return;
    setDirection(move);
    if (still) return;
    wash.setValue(1);
    Animated.timing(wash, { toValue: 0, duration: 600, useNativeDriver: false }).start();
  }, [price, still, wash]);

  const flash = wash.interpolate({
    inputRange: [0, 1],
    outputRange: [
      'rgba(0,0,0,0)',
      direction === 'down' ? 'rgba(234,57,67,0.24)' : 'rgba(22,199,132,0.24)',
    ],
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        compact ? styles.tileCompact : null,
        {
          backgroundColor: buy ? theme.colors.buyTint : theme.colors.sellTint,
          borderColor: armed
            ? theme.colors.warning
            : buy
              ? 'rgba(22,199,132,0.35)'
              : 'rgba(234,57,67,0.35)',
          opacity: busy ? 0.55 : pressed ? 0.75 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: flash, borderRadius: theme.radius.md }]}
      />
      <Text
        style={[styles.tileLabel, { color: buy ? theme.colors.positive : theme.colors.negative }]}
      >
        {armed ? `⚡ ${label}` : label}
      </Text>
      {busy ? (
        <ActivityIndicator color={theme.colors.text} size="small" />
      ) : (
        <Text
          style={[
            styles.tilePrice,
            compact ? styles.tilePriceCompact : null,
            {
              color:
                direction === 'up'
                  ? theme.colors.positive
                  : direction === 'down'
                    ? theme.colors.negative
                    : theme.colors.text,
              writingDirection: NUMERIC_DIRECTION,
            },
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {price === null ? (
            '—'
          ) : (
            <PipDigits price={price} precision={precision} compact={compact} />
          )}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * SELL or BUY as the web's ticket draws them: solid in the side's colour with
 * a light along the top, a glow beneath and the price set large, pips
 * largest; or, when it is the side not chosen, a wash of the colour with an
 * edge. One-tap arms it with an amber edge and a ⚡. It gives under the thumb
 * and a sheen runs across it — never before the press is a press.
 */
export function TradeButton({
  side,
  label,
  price,
  precision,
  onPress,
  accessibilityLabel,
  selected = true,
  armed = false,
  busy = false,
  priceFirst = false,
  compact = false,
}: {
  side: 'BUY' | 'SELL';
  label: string;
  price: string | null;
  precision?: number | undefined;
  onPress: () => void;
  accessibilityLabel: string;
  /** False for the side not chosen: washed instead of filled. */
  selected?: boolean;
  armed?: boolean;
  busy?: boolean;
  /** The price above the side's name, as the chart's order bar has it. */
  priceFirst?: boolean;
  compact?: boolean;
}): React.ReactElement {
  const buy = side === 'BUY';
  const colour = buy ? theme.colors.positive : theme.colors.negative;
  const ink = selected ? theme.colors.onSide : colour;
  const press = usePress(selected && !busy);
  const name = (
    <Text style={[styles.tradeLabel, { color: ink }]} numberOfLines={1}>
      {armed ? `⚡ ${label}` : label}
    </Text>
  );
  const figure = busy ? (
    <ActivityIndicator color={ink} size="small" />
  ) : (
    <Text
      style={[
        styles.tradePrice,
        { color: selected ? theme.colors.onSide : theme.colors.text },
        { writingDirection: NUMERIC_DIRECTION },
      ]}
      numberOfLines={1}
      adjustsFontSizeToFit
    >
      {price === null ? '—' : <PipDigits price={price} precision={precision} compact={compact} />}
    </Text>
  );
  return (
    <Animated.View
      style={[
        styles.tradeOuter,
        selected ? glow(colour, 0.8) : null,
        { transform: [{ scale: press.scale }] },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ busy, disabled: busy, selected }}
        disabled={busy}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={press.onLayout}
        style={[
          styles.trade,
          compact ? styles.tradeCompact : null,
          selected ? styles.buttonFoot : null,
          {
            backgroundColor: selected ? colour : buy ? theme.colors.buyTint : theme.colors.sellTint,
            borderColor: armed ? theme.colors.warning : withAlpha(colour, selected ? 0 : 0.45),
            opacity: busy ? 0.65 : 1,
          },
        ]}
      >
        {selected ? <Gloss /> : null}
        {selected ? <Sheen sweep={press.sweep} width={press.width} /> : null}
        {priceFirst ? figure : name}
        {priceFirst ? name : figure}
      </Pressable>
    </Animated.View>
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

/** A small filter or choice, pill-shaped; active ones fill with the accent. */
export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}): React.ReactElement {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        active ? styles.chipActive : null,
        pressed ? styles.chipPressed : null,
      ]}
    >
      <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>{label}</Text>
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
        {
          backgroundColor: buy ? theme.colors.buyTint : theme.colors.sellTint,
          borderColor: withAlpha(buy ? theme.colors.positive : theme.colors.negative, 0.35),
        },
      ]}
    >
      <Text
        style={[
          styles.sideTagLabel,
          { color: buy ? theme.colors.positive : theme.colors.negative },
        ]}
      >
        {buy ? '▲ ' : '▼ '}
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
}: {
  label: string;
  value: string;
  signed?: boolean;
  /** Words, a name or an address rather than a figure: the text face, not regrouped. */
  text?: boolean;
}): React.ReactElement {
  return (
    <View style={styles.figure}>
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
 * press (a slight shrink and dim). Filled variants carry their meaning in
 * colour: primary is the accent, buy is green, sell and danger red. Secondary
 * (and its old name, quiet) is a raised neutral box; outline is an edge only.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  busy = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** md is the 52-point default; sm (44) sits inside rows and sheets. */
  size?: 'md' | 'sm';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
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
  const press = usePress(lit);

  return (
    <Animated.View
      style={[
        styles.buttonOuter,
        lit ? glow(background) : null,
        { borderRadius: theme.radius.md, transform: [{ scale: press.scale }] },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: disabled || busy, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={press.onLayout}
        style={[
          styles.button,
          size === 'sm' ? styles.buttonSm : null,
          lit ? styles.buttonFoot : styles.buttonEdge,
          variant === 'secondary' || variant === 'quiet' ? styles.buttonRaised : null,
          variant === 'secondary' || variant === 'quiet'
            ? null
            : {
                // A filled button that cannot be pressed goes neutral rather
                // than faded: a dimmed blue or green reads as a colour, not
                // as "off".
                backgroundColor: disabled && filled ? theme.colors.surfaceRaised : background,
              },
          { opacity: busy ? 0.7 : disabled && !filled ? 0.45 : 1 },
        ]}
      >
        {lit ? <Gloss /> : null}
        {lit ? <Sheen sweep={press.sweep} width={press.width} /> : null}
        {busy ? (
          <ActivityIndicator color={ink} />
        ) : (
          <View style={styles.buttonInner}>
            {icon === undefined ? null : <Icon name={icon} color={ink} size={18} />}
            <Text
              style={[
                styles.buttonLabel,
                size === 'sm' ? styles.buttonLabelSm : null,
                { color: ink },
              ]}
            >
              {label}
            </Text>
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

/**
 * How a pressable answers a thumb: it gives a little as it is pressed and
 * springs back as it is let go, and — when it is a filled control — a sheen
 * runs across it once. Nothing moves for anyone who asked for less motion.
 */
export function usePress(shine: boolean): {
  scale: Animated.Value;
  sweep: Animated.Value;
  width: number;
  onPressIn: () => void;
  onPressOut: () => void;
  onLayout: (event: { nativeEvent: { layout: { width: number } } }) => void;
} {
  const still = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const sweep = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(0);
  return {
    scale,
    sweep,
    width,
    onPressIn: () => {
      if (still) return;
      Animated.spring(scale, {
        toValue: 0.97,
        speed: 60,
        bounciness: 0,
        useNativeDriver: NATIVE,
      }).start();
      if (!shine) return;
      sweep.setValue(0);
      Animated.timing(sweep, {
        toValue: 1,
        duration: 720,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE,
      }).start();
    },
    onPressOut: () => {
      if (still) return;
      Animated.spring(scale, {
        toValue: 1,
        speed: 22,
        bounciness: 9,
        useNativeDriver: NATIVE,
      }).start();
    },
    onLayout: (event) => setWidth(event.nativeEvent.layout.width),
  };
}

/** A light along the top of a filled control, fading down: its depth. */
export function Gloss(): React.ReactElement {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={['rgba(255,255,255,0.24)', 'rgba(255,255,255,0.06)', 'rgba(255,255,255,0)']}
      locations={[0, 0.45, 1]}
      style={StyleSheet.absoluteFill}
    />
  );
}

/** The sheen a press sends across a filled control, once. */
export function Sheen({
  sweep,
  width,
}: {
  sweep: Animated.Value;
  width: number;
}): React.ReactElement | null {
  if (width <= 0) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.sheen,
        {
          width: width * 0.4,
          transform: [
            {
              translateX: sweep.interpolate({
                inputRange: [0, 1],
                outputRange: [-width * 0.6, width * 1.25],
              }),
            },
            { skewX: '-18deg' },
          ],
        },
      ]}
    >
      <LinearGradient
        colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.34)', 'rgba(255,255,255,0)']}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

/**
 * The app's one text field: a label above, the box, and an optional line
 * under it. The box takes the accent's edge while it has the focus, so the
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
}): React.ReactElement {
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.inputWrap}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput
        style={[styles.input, focused ? styles.inputFocused : null]}
        value={value}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType={keyboard ?? 'default'}
        accessibilityLabel={label}
        placeholder={placeholder ?? ''}
        placeholderTextColor={theme.colors.textFaint}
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

export function Empty({
  message,
  icon,
  art,
  hint,
  action,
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
}): React.ReactElement {
  return (
    <View style={styles.empty}>
      {art !== undefined ? (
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

export function ErrorNote({ message }: { message: string }): React.ReactElement {
  return (
    <View style={styles.error}>
      {/* Stated, not swallowed. A screen that silently shows nothing when a
          request fails is one a trader cannot tell from an empty account. */}
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

/**
 * Choices side by side, one active — Positions | Orders, Sign in | Register.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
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

  // The thumb slides under the chosen label, as the web's segmented controls
  // do: track padding 4, gaps 4, a one-point edge each side.
  const count = options.length;
  const slot = count === 0 || width === 0 ? 0 : (width - 2 - 8 - (count - 1) * 4) / count;
  const offsets = options.map((_, i) => i * (slot + 4));
  return (
    <View
      style={styles.segmented}
      accessibilityRole="tablist"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {slot <= 0 ? null : (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segmentThumb,
            {
              width: slot,
              transform: [
                {
                  translateX:
                    count < 2
                      ? 0
                      : at.interpolate({
                          inputRange: options.map((_, i) => i),
                          outputRange: offsets,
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
            style={[styles.segment, slot <= 0 && active ? styles.segmentActive : null]}
          >
            <Text style={[styles.segmentLabel, active ? styles.segmentLabelActive : null]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * The back arrow for a screen reached from More. Those screens live among the
 * tabs (so the tab bar stays), and a tab has no back button of its own.
 */
export function BackButton(): React.ReactElement {
  const router = useRouter();
  const { rtl } = useLocale();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={12}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/more'))}
      style={{ paddingHorizontal: 12, transform: [{ scaleX: rtl ? 1 : -1 }] }}
    >
      <Icon name="chevron" color={theme.colors.text} />
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  segmented: {
    ...sunken(),
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: theme.radius.lg,
  },
  segmentThumb: {
    ...raised(),
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
  },

  segment: {
    flex: 1,
    minHeight: theme.control.sm,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentActive: raised(),

  segmentLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  segmentLabelActive: { fontFamily: theme.font.semibold, color: theme.colors.text },
  screen: { flex: 1, backgroundColor: theme.colors.background, padding: theme.spacing(2) },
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
  buttonOuter: { marginTop: theme.spacing(1) },
  buttonFoot: {
    // A darker foot under the gloss: the control sits on the page, it is not
    // printed on it.
    borderBottomWidth: 2,
    borderBottomColor: 'rgba(0,0,0,0.14)',
  },
  buttonRaised: raised(),
  tradeOuter: { flex: 1, borderRadius: theme.radius.md },
  trade: {
    minHeight: 60,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing(1),
    paddingVertical: 6,
    overflow: 'hidden',
    gap: 1,
  },
  tradeCompact: { minHeight: theme.control.lg, paddingVertical: 4 },
  tradeLabel: { fontFamily: theme.font.bold, fontSize: theme.type.caption, letterSpacing: 1.2 },
  tradePrice: { fontFamily: theme.font.monoBold, fontSize: theme.type.title },
  sheen: { position: 'absolute', top: -8, bottom: -8, left: 0 },

  figure: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(0.9),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.colors.border,
  },
  figureLabel: {
    flexShrink: 0,
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  figureValue: {
    fontFamily: theme.font.mono,
    color: theme.colors.text,
    fontSize: theme.type.body,
    // A long value — an email address — wraps under itself, never over its label.
    flexShrink: 1,
    textAlign: 'right',
  },
  figureText: { fontFamily: theme.font.semibold },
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
  buttonEdge: { borderWidth: 1, borderColor: theme.colors.borderStrong },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  buttonLabel: {
    fontFamily: theme.font.semibold,
    fontSize: theme.type.body,
    letterSpacing: 0.1,
  },
  buttonLabelSm: { fontSize: theme.type.small },
  inputWrap: { marginBottom: theme.spacing(1.5) },
  inputLabel: fieldLabel(),
  input: field(),
  inputFocused: {
    borderColor: theme.colors.focus,
    backgroundColor: theme.colors.surface,
    // The web's focus ring: the edge, and a wash of the signal around it.
    boxShadow: `0px 0px 0px 3px ${withAlpha(theme.colors.focus, 0.18)}`,
  },
  inputHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },
  tile: {
    flex: 1,
    overflow: 'hidden',
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    paddingHorizontal: theme.spacing(1),
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileCompact: { minHeight: theme.control.md, paddingVertical: 4, borderRadius: theme.radius.sm },
  tileLabel: { fontFamily: theme.font.heavy, fontSize: theme.type.caption, letterSpacing: 1 },
  tilePrice: { fontFamily: theme.font.monoBold, fontSize: theme.type.title, marginTop: 4 },
  tilePriceCompact: { fontFamily: theme.font.monoBold, fontSize: theme.type.small, marginTop: 0 },
  pipHead: { fontFamily: theme.font.monoBold, fontSize: theme.type.body },
  pipBig: { fontFamily: theme.font.monoHeavy, fontSize: 24 },
  pipTail: { fontFamily: theme.font.monoBold, fontSize: theme.type.small },
  pipHeadCompact: { fontFamily: theme.font.monoBold, fontSize: theme.type.label },
  pipBigCompact: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.title },
  pipTailCompact: { fontFamily: theme.font.monoBold, fontSize: theme.type.caption },
  chip: {
    paddingHorizontal: theme.spacing(1.75),
    minHeight: theme.control.sm,
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  chipActive: { borderColor: theme.colors.accent, backgroundColor: theme.colors.accentTint },
  chipPressed: { transform: [{ scale: 0.96 }] },
  chipLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  chipLabelActive: { fontFamily: theme.font.bold, color: theme.colors.accent },
  sideTag: {
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  sideTagLabel: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.label },
  empty: { padding: theme.spacing(5), alignItems: 'center', gap: theme.spacing(1) },
  emptyIcon: {
    width: 64,
    height: 64,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accentTint,
    borderWidth: 1,
    borderColor: withAlpha(theme.colors.accent, 0.25),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing(0.5),
  },
  emptyTitle: { fontFamily: theme.font.semibold, color: theme.colors.text },
  emptyHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.small,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 260,
  },
  emptyText: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    textAlign: 'center',
    lineHeight: 20,
  },
  error: {
    backgroundColor: theme.colors.sellTint,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: withAlpha(theme.colors.negative, 0.4),
    borderLeftWidth: 4,
    borderLeftColor: theme.colors.negative,
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  errorText: {
    fontFamily: theme.font.regular,
    color: theme.colors.negative,
    fontSize: theme.type.body,
  },
}));
