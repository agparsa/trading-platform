import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { groupDigits } from '../lib/format';
import { useT } from '../lib/i18n';
import { showPrice, usePrecisions } from '../lib/precisions';
import { lift } from '../lib/surfaces';
import { formatSigned, theme, themedStyles, withAlpha } from '../lib/theme';
import {
  dismissMoment,
  isWinning,
  useTradeMoments,
  type TradeMoment,
  type TradeMomentKind,
} from '../lib/trade-moments';
import { useReducedMotion } from '../lib/use-reduced-motion';
import type { MessageKey } from '../lib/messages';

const NATIVE = Platform.OS !== 'web';

const TITLE: Readonly<Record<Exclude<TradeMomentKind, 'opened'>, MessageKey>> = {
  target: 'moment.target',
  stop: 'moment.stop',
  trail: 'moment.trail',
  liquidated: 'moment.liquidated',
  level: 'moment.level',
};

/** Twelve sparks round a circle, at two reaches, for a target. */
const SPARKS = Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * Math.PI * 2;
  const reach = index % 2 === 0 ? 46 : 30;
  return { dx: Math.cos(angle) * reach, dy: Math.sin(angle) * reach };
});

/**
 * The app's moments, over every screen: a card that drops in under the status
 * bar when a position opens, a target is reached or a stop is hit — the web
 * terminal's chart moments, for a trader who is not looking at the chart.
 *
 * A target bursts into sparks; a stop jolts once. Each comes from the
 * server's frame (`lib/trade-moments.ts`), never ahead of it. Pressed, it
 * goes. Anyone who asked their phone for less motion gets the card still.
 */
export function MomentOverlay(): React.ReactElement | null {
  const moments = useTradeMoments();
  const insets = useSafeAreaInsets();
  const current = moments[moments.length - 1];
  if (current === undefined) return null;
  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <MomentCard key={current.id} moment={current} top={insets.top + 8} />
    </View>
  );
}

function MomentCard({ moment, top }: { moment: TradeMoment; top: number }): React.ReactElement {
  const t = useT();
  const still = useReducedMotion();
  const winning = isWinning(moment);
  const opened = moment.kind === 'opened';
  const told = moment.kind === 'level';
  const colour = told
    ? theme.colors.accent
    : opened
      ? moment.side === 'SELL'
        ? theme.colors.negative
        : theme.colors.positive
      : winning
        ? theme.colors.profit
        : theme.colors.negative;

  const drop = useRef(new Animated.Value(still ? 1 : 0)).current;
  const shake = useRef(new Animated.Value(0)).current;
  const burst = useRef(new Animated.Value(0)).current;
  const ring = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (still) return;
    const motions: Animated.CompositeAnimation[] = [
      Animated.spring(drop, { toValue: 1, friction: 7, tension: 90, useNativeDriver: NATIVE }),
      Animated.timing(ring, {
        toValue: 1,
        duration: 1100,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: NATIVE,
      }),
    ];
    if (moment.kind === 'target' || (moment.kind === 'trail' && winning)) {
      motions.push(
        Animated.timing(burst, {
          toValue: 1,
          duration: 950,
          delay: 120,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: NATIVE,
        }),
      );
    }
    if (!opened && !told && !winning) {
      const step = (to: number) =>
        Animated.timing(shake, { toValue: to, duration: 55, useNativeDriver: NATIVE });
      motions.push(
        Animated.sequence([
          Animated.delay(160),
          step(-9),
          step(9),
          step(-6),
          step(6),
          step(-3),
          step(0),
        ]),
      );
    }
    Animated.parallel(motions).start();
    // Leaves a little before the store lets it go, so it is seen to go.
    const leave = setTimeout(() => {
      Animated.timing(drop, {
        toValue: 0,
        duration: 260,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: NATIVE,
      }).start();
    }, 2_350);
    return () => clearTimeout(leave);
  }, [burst, drop, moment.kind, opened, ring, shake, still, told, winning]);

  const title = opened
    ? t('moment.opened', { side: moment.side ?? '', volume: moment.volume ?? '' })
    : t(TITLE[moment.kind as Exclude<TradeMomentKind, 'opened'>]);
  const precision = usePrecisions()[moment.symbol];
  const where = t('moment.at', {
    symbol: moment.symbol,
    price: moment.price === null ? '—' : showPrice(moment.price, precision),
  });

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        {
          top,
          opacity: drop,
          transform: [
            { translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-28, 0] }) },
            { scale: drop.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
            { translateX: shake },
          ],
        },
      ]}
    >
      <Pressable
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${title}. ${where}${moment.pnl === null ? '' : `. ${moment.pnl}`}`}
        accessibilityHint={t('moment.dismiss')}
        onPress={() => dismissMoment(moment.id)}
        style={styles.card}
      >
        <View style={styles.discWrap}>
          {still ? null : (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.ring,
                {
                  borderColor: colour,
                  opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
                  transform: [
                    { scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) },
                  ],
                },
              ]}
            />
          )}
          {still
            ? null
            : SPARKS.map((spark, index) => (
                <Animated.View
                  key={index}
                  pointerEvents="none"
                  style={[
                    styles.spark,
                    {
                      backgroundColor: colour,
                      opacity: burst.interpolate({
                        inputRange: [0, 0.1, 1],
                        outputRange: [0, 1, 0],
                      }),
                      transform: [
                        {
                          translateX: burst.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0, spark.dx],
                          }),
                        },
                        {
                          translateY: burst.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0, spark.dy],
                          }),
                        },
                        {
                          scale: burst.interpolate({ inputRange: [0, 1], outputRange: [1, 0.4] }),
                        },
                      ],
                    },
                  ]}
                />
              ))}
          <View style={[styles.disc, { backgroundColor: colour }]}>
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(255,255,255,0.35)', 'rgba(255,255,255,0)']}
              style={StyleSheet.absoluteFill}
            />
            <Glyph kind={moment.kind} winning={winning} />
          </View>
        </View>
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.where} numberOfLines={1}>
            {where}
          </Text>
        </View>
        {moment.pnl === null ? null : (
          <View style={[styles.pnl, { backgroundColor: withAlpha(colour, 0.14) }]}>
            <Text style={[styles.pnlText, { color: colour }]}>
              {formatSigned(groupDigits(moment.pnl))}
            </Text>
          </View>
        )}
      </Pressable>
    </Animated.View>
  );
}

function Glyph({ kind, winning }: { kind: TradeMomentKind; winning: boolean }): React.ReactElement {
  const ink = theme.colors.onSide;
  return (
    <Svg width={18} height={18} viewBox="0 0 16 16" fill="none">
      {kind === 'opened' ? (
        <Path d="M8 3v10M3 8h10" stroke={ink} strokeWidth={2.2} strokeLinecap="round" />
      ) : kind === 'level' ? (
        <Path
          d="M4.2 11V7.2a3.8 3.8 0 0 1 7.6 0V11M2.8 11h10.4M7 13.4h2"
          stroke={ink}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : winning ? (
        <Path
          d="m3.2 8.4 3 3L12.8 4.6"
          stroke={ink}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <Path d="M8 3.2v5.6M8 11.6v.4" stroke={ink} strokeWidth={2.4} strokeLinecap="round" />
      )}
    </Svg>
  );
}

const styles = themedStyles(() => ({
  wrap: { position: 'absolute', left: theme.spacing(1.5), right: theme.spacing(1.5) },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1.25),
    paddingVertical: theme.spacing(1.25),
    paddingLeft: theme.spacing(1.25),
    paddingRight: theme.spacing(1.5),
    borderRadius: theme.radius.xl,
    backgroundColor: theme.colors.surface,
    ...lift(),
  },
  discWrap: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  disc: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
  },
  spark: { position: 'absolute', width: 6, height: 6, borderRadius: 3 },
  words: { flex: 1, minWidth: 0 },
  title: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.body },
  where: {
    fontFamily: theme.font.medium,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginTop: 2,
  },
  pnl: { borderRadius: theme.radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  pnlText: { fontFamily: theme.font.monoHeavy, fontSize: theme.type.body },
}));
