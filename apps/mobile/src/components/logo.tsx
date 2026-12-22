import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { theme } from '../lib/theme';

/** The product's own name, as it is written. */
export const PRODUCT_NAME = 'GoTrade.io';

/**
 * GoTrade.io's mark: the G of its name drawn as one stroke, in the name's
 * colours flowing into each other, with a rising arrow leaving it — trading,
 * and going up. The same drawing as the launcher icon (`assets/images/logo.svg`),
 * so the app and its icon agree.
 */
export function Logo({ size = 72 }: { size?: number }): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024" accessibilityLabel={PRODUCT_NAME}>
      <Defs>
        <LinearGradient id="logoTile" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#141B33" />
          <Stop offset="1" stopColor="#070A14" />
        </LinearGradient>
        <LinearGradient id="logoG" x1="0.1" y1="0.9" x2="0.9" y2="0.1">
          <Stop offset="0" stopColor="#4F8CFF" />
          <Stop offset="0.38" stopColor="#A28BFF" />
          <Stop offset="0.72" stopColor="#FF6B6B" />
          <Stop offset="1" stopColor="#FFB84D" />
        </LinearGradient>
      </Defs>
      <Rect width={1024} height={1024} rx={232} fill="url(#logoTile)" />
      <Path
        d="M676 348 A240 240 0 1 0 752 512 L560 512"
        fill="none"
        stroke="url(#logoG)"
        strokeWidth={112}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M600 600 L812 300"
        fill="none"
        stroke="#2DD4BF"
        strokeWidth={72}
        strokeLinecap="round"
      />
      <Path
        d="M700 268 L842 258 L832 400 Z"
        fill="#2DD4BF"
        stroke="#2DD4BF"
        strokeWidth={28}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** The colour of each letter on the ink, where the light theme's would be too dark. */
const LETTERS_ON_INK = [
  '#4F8CFF',
  '#FF6B6B',
  '#FFB84D',
  '#4F8CFF',
  '#2DD4BF',
  '#A28BFF',
  '#FF6B6B',
] as const;

/** The colour of each letter of "GoTrade", in order. */
const LETTERS = (): readonly string[] => [
  theme.colors.brandBlue,
  theme.colors.brandCoral,
  theme.colors.brandAmber,
  theme.colors.brandBlue,
  theme.colors.brandTeal,
  theme.colors.brandViolet,
  theme.colors.brandCoral,
];

/**
 * The name as a wordmark. "GoTrade.io" is set letter by letter in the brand's
 * five colours, with ".io" quieter, so the name itself is the colour of the
 * product. Any other name — a firm's own, from its branding — is set plainly
 * in the text colour.
 */
export function Wordmark({
  name,
  size = 28,
  onInk = false,
}: {
  name: string;
  size?: number;
  onInk?: boolean;
}): React.ReactElement {
  const ours = name.trim().toLowerCase() === PRODUCT_NAME.toLowerCase();
  const style = { fontFamily: theme.font.heavy, fontSize: size, letterSpacing: -0.4 } as const;
  if (!ours) {
    return (
      <Text
        style={[style, { color: onInk ? theme.colors.inkText : theme.colors.text }]}
        accessibilityLabel={name}
      >
        {name}
      </Text>
    );
  }
  const colours = onInk ? LETTERS_ON_INK : LETTERS();
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'baseline' }}
      accessible
      accessibilityLabel={PRODUCT_NAME}
    >
      {'GoTrade'.split('').map((letter, index) => (
        <Text key={index} style={[style, { color: colours[index] ?? theme.colors.text }]}>
          {letter}
        </Text>
      ))}
      <Text style={[style, { color: onInk ? theme.colors.inkMuted : theme.colors.textMuted }]}>
        .io
      </Text>
    </View>
  );
}
