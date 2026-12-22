import React, { useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { entrySideOf } from '@tp/financial-core';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { PressLight, usePress } from './press';
import { Dots, PipDigits } from './ui';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { sidePaths } from '../lib/shapes';
import { theme, themedStyles, withAlpha } from '../lib/theme';

type Side = 'BUY' | 'SELL';

const HEIGHT = 66;
const LEAN = 18;
const GAP = 4;

/**
 * Sell and Buy as one control: two halves that meet on a slant — the lean of
 * the mark's arrow — with the spread sitting on the seam between the two
 * prices it separates. Sell at the bid on the left and Buy at the ask on the
 * right, in every language, because a price ladder reads left to right like
 * its figures.
 *
 * With `selected` it is a choice: the chosen half is full of its colour and
 * the other is a wash of its own. One-tap arms it with an amber edge and a
 * bolt on each side, because a press then sends an order.
 */
export function SidePair({
  bid,
  ask,
  spread,
  precision,
  labels,
  selected = null,
  armed = false,
  busy = null,
  onInk = false,
  accessibilityLabels,
  onPress,
}: {
  bid: string | null;
  ask: string | null;
  /** In points, already worked out; left out when there is no price. */
  spread?: string | null;
  precision?: number | undefined;
  labels: Readonly<Record<Side, string>>;
  /** Which side is chosen, on the ticket. `null` when both are buttons. */
  selected?: Side | null;
  armed?: boolean;
  /** The side whose order is on its way. */
  busy?: Side | null;
  onInk?: boolean;
  accessibilityLabels: Readonly<Record<Side, string>>;
  onPress: (side: Side) => void;
}): React.ReactElement {
  const [width, setWidth] = useState(0);
  const half = (side: Side) => (
    <Half
      side={side}
      width={width}
      label={labels[side]}
      price={{ bid, ask }[entrySideOf(side)]}
      precision={precision}
      filled={selected === null || selected === side}
      chosen={selected === null ? undefined : selected === side}
      armed={armed}
      busy={busy === side}
      disabled={busy !== null}
      onInk={onInk}
      accessibilityLabel={accessibilityLabels[side]}
      onPress={() => onPress(side)}
    />
  );
  return (
    <View style={styles.pair} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width === 0 ? null : (
        <>
          {half('SELL')}
          {half('BUY')}
          {spread === null || spread === undefined ? null : (
            <View pointerEvents="none" style={[styles.spread, onInk ? styles.spreadInk : null]}>
              <Text style={[styles.spreadText, onInk ? { color: theme.colors.inkText } : null]}>
                {spread}
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

function Half({
  side,
  width,
  label,
  price,
  precision,
  filled,
  chosen,
  armed,
  busy,
  disabled,
  onInk,
  accessibilityLabel,
  onPress,
}: {
  side: Side;
  width: number;
  label: string;
  price: string | null;
  precision: number | undefined;
  filled: boolean;
  chosen: boolean | undefined;
  armed: boolean;
  busy: boolean;
  disabled: boolean;
  onInk: boolean;
  accessibilityLabel: string;
  onPress: () => void;
}): React.ReactElement {
  const press = usePress();
  const buy = side === 'BUY';
  const colour = buy ? theme.colors.positive : theme.colors.negative;
  // The half not chosen: a wash of its colour, in the stage's own green and red there.
  const quiet = onInk ? (buy ? theme.colors.inkUp : theme.colors.inkDown) : colour;
  const wash = withAlpha(quiet, onInk ? 0.16 : 0.1);
  const ink = filled ? theme.colors.onSide : quiet;
  const paths = sidePaths({
    width,
    height: HEIGHT,
    lean: LEAN,
    gap: GAP,
    radius: theme.radius.md,
    seamRadius: 5,
  });
  // Each half's touch stops at the middle of the seam: neither takes the other's.
  const reach = width / 2 + LEAN / 2;
  return (
    <Animated.View
      style={[
        styles.half,
        { width: reach, transform: [{ scale: press.scale }] },
        buy ? { right: 0 } : { left: 0 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{
          busy,
          disabled,
          ...(chosen === undefined ? {} : { selected: chosen }),
        }}
        disabled={disabled}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        onLayout={press.onLayout}
        style={styles.touch}
      >
        <Svg
          pointerEvents="none"
          width={width}
          height={HEIGHT}
          style={[StyleSheet.absoluteFill, buy ? { left: reach - width } : null]}
          accessibilityElementsHidden
        >
          <Defs>
            <LinearGradient id={`lit${side}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.16" />
              <Stop offset="0.6" stopColor="#FFFFFF" stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Path
            d={buy ? paths.buy : paths.sell}
            fill={filled ? colour : wash}
            {...(armed ? { stroke: theme.colors.warning, strokeWidth: 2.5 } : {})}
          />
          {filled ? <Path d={buy ? paths.buy : paths.sell} fill={`url(#lit${side})`} /> : null}
        </Svg>
        <PressLight press={press} />
        <View
          pointerEvents="none"
          style={[styles.words, buy ? { alignItems: 'flex-end' } : { alignItems: 'flex-start' }]}
        >
          <Text style={[styles.label, { color: ink }]} numberOfLines={1}>
            {armed ? `⚡ ${label}` : label}
          </Text>
          {busy ? (
            <Dots colour={ink} />
          ) : (
            <Text
              style={[
                styles.price,
                {
                  color: filled
                    ? theme.colors.onSide
                    : onInk
                      ? theme.colors.inkText
                      : theme.colors.text,
                  writingDirection: NUMERIC_DIRECTION,
                },
              ]}
              numberOfLines={1}
            >
              {price === null ? '—' : <PipDigits price={price} precision={precision} />}
            </Text>
          )}
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = themedStyles(() => ({
  pair: { height: HEIGHT, width: '100%' },
  half: { position: 'absolute', top: 0, height: HEIGHT },
  touch: { flex: 1, overflow: 'hidden', borderRadius: theme.radius.md },
  words: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing(2),
  },
  label: { fontFamily: theme.font.bold, fontSize: theme.type.label },
  price: { fontFamily: theme.font.monoBold, fontSize: theme.type.title, marginTop: -2 },
  spread: {
    position: 'absolute',
    alignSelf: 'center',
    top: HEIGHT / 2 - 11,
    height: 22,
    minWidth: 30,
    paddingHorizontal: 7,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spreadInk: { backgroundColor: theme.colors.ink },
  spreadText: {
    fontFamily: theme.font.monoBold,
    color: theme.colors.text,
    fontSize: theme.type.label,
  },
}));
