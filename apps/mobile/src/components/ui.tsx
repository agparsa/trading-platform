import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Icon, type IconName } from './icons';
import { useLocale } from '../lib/i18n';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { moved, theme, themedStyles } from '../lib/theme';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { instrumentMark } from '../lib/instrument-mark';
import { PnlText } from './pnl-text';
import { splitPips } from '../lib/price';
import { groupDigits } from '../lib/format';
import { box, boxTitle, field, fieldLabel, raised, sunken } from '../lib/surfaces';

/**
 * The pieces every screen is built from.
 *
 * The look is a trading terminal's: near-black, cards with a hairline edge,
 * prices in tabular figures, buy green and sell red as tinted tiles, money
 * made blue. Twenty screens now share it, which is when a kit earns its keep.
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
  const mark = instrumentMark(code);
  if (mark.flags !== undefined) {
    // A pair: the base's flag, and the quote's tucked under its corner.
    const big = Math.round(size * 0.7);
    const small = Math.round(size * 0.54);
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size }}
      >
        {/* The quote's flag first, so the base's sits over it, in front. */}
        <View
          style={[
            styles.flag,
            styles.flagQuote,
            { width: small, height: small, borderRadius: small / 2 },
          ]}
        >
          <Text style={{ fontSize: small * 0.82, lineHeight: small }}>{mark.flags[1]}</Text>
        </View>
        <View style={[styles.flag, { width: big, height: big, borderRadius: big / 2 }]}>
          <Text style={{ fontSize: big * 0.82, lineHeight: big }}>{mark.flags[0]}</Text>
        </View>
      </View>
    );
  }
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: `${mark.color}26`,
        borderWidth: 1,
        borderColor: `${mark.color}66`,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          fontFamily: theme.font.heavy,
          color: mark.color,
          fontSize: mark.glyph.length > 1 ? size * 0.34 : size * 0.44,
        }}
      >
        {mark.glyph}
      </Text>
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
      style={[styles.chip, active ? styles.chipActive : null]}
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

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        size === 'sm' ? styles.buttonSm : null,
        filled && !disabled ? null : styles.buttonEdge,
        {
          // A filled button that cannot be pressed goes neutral rather than
          // faded: a dimmed amber or green reads as a colour, not as "off".
          backgroundColor: disabled && filled ? theme.colors.surfaceRaised : background,
          opacity: busy ? 0.6 : disabled && !filled ? 0.45 : pressed ? 0.86 : 1,
          transform: [{ scale: pressed && !disabled && !busy ? 0.98 : 1 }],
        },
      ]}
    >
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
  hint,
  action,
}: {
  message: string;
  /** A glyph above the message, for an empty list that is a state rather than a wait. */
  icon?: IconName;
  /** A sentence under it: what would fill this. */
  hint?: string;
  /** The step that would fill it. */
  action?: { label: string; onPress: () => void };
}): React.ReactElement {
  return (
    <View style={styles.empty}>
      {icon === undefined ? null : (
        <View style={styles.emptyIcon}>
          <Icon name={icon} size={26} color={theme.colors.textMuted} />
        </View>
      )}
      <Text style={[styles.emptyText, icon === undefined ? null : styles.emptyTitle]}>
        {message}
      </Text>
      {hint === undefined ? null : <Text style={styles.emptyHint}>{hint}</Text>}
      {action === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          style={({ pressed }) => [styles.emptyAction, pressed ? { opacity: 0.8 } : null]}
        >
          <Text style={styles.emptyActionText}>{action.label}</Text>
        </Pressable>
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
  return (
    <View style={styles.segmented} accessibilityRole="tablist">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, active ? styles.segmentActive : null]}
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
  segmentLabelActive: { fontFamily: theme.font.bold, color: theme.colors.text },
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
    marginTop: theme.spacing(1),
  },
  buttonSm: { minHeight: theme.control.md, paddingHorizontal: theme.spacing(2) },
  buttonEdge: { borderWidth: 1, borderColor: theme.colors.borderStrong },
  buttonInner: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  buttonLabel: {
    fontFamily: theme.font.bold,
    fontSize: theme.type.body,
    letterSpacing: 0.2,
  },
  buttonLabelSm: { fontSize: theme.type.small },
  inputWrap: { marginBottom: theme.spacing(1.5) },
  inputLabel: fieldLabel(),
  input: field(),
  inputFocused: { borderColor: theme.colors.focus, backgroundColor: theme.colors.surface },
  inputHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },
  flag: {
    position: 'absolute',
    top: 0,
    left: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: theme.colors.surface,
  },
  flagQuote: { top: undefined, left: undefined, right: 0, bottom: 0 },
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
  tileCompact: { minHeight: 40, paddingVertical: 4, borderRadius: theme.radius.sm },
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
  chipLabel: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
  },
  chipLabelActive: { color: theme.colors.text },
  sideTag: { borderRadius: theme.radius.xs, paddingHorizontal: 8, paddingVertical: 4 },
  sideTagLabel: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.label },
  empty: { padding: theme.spacing(5), alignItems: 'center', gap: theme.spacing(1) },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.surfaceRaised,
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
  emptyAction: {
    marginTop: theme.spacing(1),
    paddingHorizontal: theme.spacing(2.5),
    minHeight: theme.control.md,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptyActionText: {
    fontFamily: theme.font.bold,
    color: theme.colors.onAccent,
    fontSize: theme.type.small,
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.negative,
    padding: theme.spacing(1.5),
    marginBottom: theme.spacing(1.5),
  },
  errorText: {
    fontFamily: theme.font.regular,
    color: theme.colors.negative,
    fontSize: theme.type.body,
  },
}));
