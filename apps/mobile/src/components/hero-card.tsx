import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { currentScheme, theme, themedStyles, withAlpha } from '../lib/theme';
import { glow } from '../lib/surfaces';

/**
 * Ink on the hero card's blue. White and its tints carry the words; profit and
 * loss are lightened so they still read on the blue — the theme's own green
 * and red are drawn for white and near-black pages, not for this one.
 */
export const HERO_INK = {
  text: '#FFFFFF',
  muted: 'rgba(255,255,255,0.74)',
  faint: 'rgba(255,255,255,0.52)',
  rule: 'rgba(255,255,255,0.18)',
  wash: 'rgba(255,255,255,0.14)',
  up: '#7CF2C9',
  down: '#FFB1B8',
  warn: '#FFD27A',
} as const;

/**
 * The account, as a card: the signal blue in a gradient, a soft light in its
 * corner and a faint rising line along its foot, with the figures on it in
 * white. The one place the app spends colour on a surface — the money the
 * trader has — on the account screen and at the top of Trade.
 *
 * Decoration is drawn, not data: the line has no axis and no figures and
 * cannot be read as a price.
 */
export function HeroCard({
  children,
  style,
  accessibilityLabel,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}): React.ReactElement {
  const night = currentScheme() === 'dark';
  return (
    <View
      style={[styles.outer, glow(theme.colors.accent, night ? 0.55 : 0.45), style]}
      accessibilityLabel={accessibilityLabel}
    >
      <View style={styles.clip}>
        <LinearGradient
          colors={night ? ['#2A5BD8', '#173394', '#0D1B4F'] : ['#2E63EC', '#1C43C2', '#11308F']}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Svg
          style={StyleSheet.absoluteFill}
          viewBox="0 0 360 200"
          preserveAspectRatio="xMidYMid slice"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Defs>
            <RadialGradient id="corner" cx="88%" cy="6%" r="55%">
              <Stop offset="0" stopColor="#5EEAD4" stopOpacity="0.42" />
              <Stop offset="1" stopColor="#5EEAD4" stopOpacity="0" />
            </RadialGradient>
            <RadialGradient id="foot" cx="8%" cy="100%" r="60%">
              <Stop offset="0" stopColor="#A78BFA" stopOpacity="0.30" />
              <Stop offset="1" stopColor="#A78BFA" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx="320" cy="12" r="190" fill="url(#corner)" />
          <Circle cx="30" cy="200" r="200" fill="url(#foot)" />
          <Circle cx="330" cy="40" r="74" stroke="#FFFFFF" strokeOpacity="0.08" fill="none" />
          <Circle cx="330" cy="40" r="112" stroke="#FFFFFF" strokeOpacity="0.05" fill="none" />
          <Path
            d="M0 176 C 40 170, 62 150, 96 156 S 150 128, 186 134 S 250 96, 292 102 S 340 70, 360 64"
            stroke="#FFFFFF"
            strokeOpacity="0.16"
            strokeWidth="2"
            fill="none"
          />
        </Svg>
        <View style={styles.inner}>{children}</View>
      </View>
    </View>
  );
}

/** DEMO or LIVE on the hero: a glass pill, the dot in the kind's colour. */
export function HeroBadge({ label, live }: { label: string; live: boolean }): React.ReactElement {
  return (
    <View style={styles.badge}>
      <View style={[styles.dot, { backgroundColor: live ? HERO_INK.up : HERO_INK.warn }]} />
      <Text style={styles.badgeText}>{label}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  outer: { borderRadius: theme.radius.lg + 4, marginBottom: theme.spacing(1.5) },
  clip: {
    borderRadius: theme.radius.lg + 4,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: withAlpha('#FFFFFF', 0.12),
  },
  inner: { padding: theme.spacing(2) },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: theme.radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: HERO_INK.wash,
    borderWidth: 1,
    borderColor: HERO_INK.rule,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: {
    fontFamily: theme.font.bold,
    color: HERO_INK.text,
    fontSize: theme.type.caption,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
}));
