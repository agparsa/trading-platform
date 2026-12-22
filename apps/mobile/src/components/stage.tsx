import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import Svg, { Defs, LinearGradient as Gradient, Path, Stop } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountHeaderChip } from './account-type';
import { Icon } from './icons';
import { useLocale, useT } from '../lib/i18n';
import { theme, themedStyles } from '../lib/theme';

/**
 * The head of every screen: the ink the mark is drawn on, with the screen's
 * name, which account it is acting on, and the one live figure the screen is
 * for. It ends in a lip of the page's own colour with rounded shoulders, so
 * what follows reads as a sheet laid over the ink.
 *
 * The mark's arc crosses its corner, cut off by the screen's edge. Decoration:
 * it has no figures and moves nothing.
 */
export function Stage({
  title,
  lead,
  back = false,
  right,
  sheet = 'background',
  arc = true,
  children,
}: {
  title?: string;
  /** In place of the title: an instrument to choose, a person. */
  lead?: React.ReactNode;
  back?: boolean;
  /** The account, unless the screen is the account; `null` leaves it empty. */
  right?: React.ReactNode;
  /** The colour of what follows: the page, or a list's own white. */
  sheet?: 'background' | 'surface';
  /** Left out where the stage carries the ring itself: one of the mark at a time. */
  arc?: boolean;
  children?: React.ReactNode;
}): React.ReactElement {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.stage}>
      {/* The ink stops behind the lip rather than under it: a stage whose
          height falls between two pixels would show a dark line there. */}
      <View style={styles.ink}>
        <LinearGradient
          colors={[theme.colors.inkLit, theme.colors.ink]}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.6, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {arc ? <StageArc /> : null}
      </View>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: theme.spacing(2) }}>
        <View style={styles.head}>
          {back ? <StageBack /> : null}
          {lead ?? (
            <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
              {title}
            </Text>
          )}
          <View style={{ flex: 1 }} />
          {right === undefined ? <AccountHeaderChip /> : right}
        </View>
        {children}
      </View>
      <View
        style={[
          styles.lip,
          {
            backgroundColor: sheet === 'surface' ? theme.colors.surface : theme.colors.background,
          },
        ]}
      />
    </View>
  );
}

/** Back, on the ink: from a screen reached from More, or from the ticket. */
function StageBack(): React.ReactElement {
  const t = useT();
  const router = useRouter();
  const { rtl } = useLocale();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('common.back')}
      hitSlop={10}
      onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/more'))}
      style={({ pressed }) => [
        styles.back,
        { transform: [{ scaleX: rtl ? 1 : -1 }], opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Icon name="chevron" color={theme.colors.inkText} size={20} />
    </Pressable>
  );
}

/** The mark's arc, large and faint, leaving by the corner. */
function StageArc(): React.ReactElement {
  return (
    <Svg
      width={300}
      height={300}
      viewBox="0 0 1024 1024"
      style={styles.arc}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <Gradient id="stageArc" x1="0.1" y1="0.9" x2="0.9" y2="0.1">
          <Stop offset="0" stopColor="#4F8CFF" stopOpacity="0.30" />
          <Stop offset="0.45" stopColor="#A28BFF" stopOpacity="0.20" />
          <Stop offset="0.8" stopColor="#FF6B6B" stopOpacity="0.10" />
          <Stop offset="1" stopColor="#FFB84D" stopOpacity="0" />
        </Gradient>
      </Defs>
      <Path
        d="M676 348 A240 240 0 1 0 752 512 L560 512"
        fill="none"
        stroke="url(#stageArc)"
        strokeWidth={112}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const styles = themedStyles(() => ({
  stage: { overflow: 'hidden' },
  ink: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 4,
    overflow: 'hidden',
    backgroundColor: theme.colors.ink,
  },
  arc: { position: 'absolute', right: -120, top: -70 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(1),
    minHeight: theme.control.md,
  },
  title: {
    flexShrink: 1,
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading + 4,
    letterSpacing: -0.6,
  },
  back: {
    width: theme.control.sm,
    height: theme.control.sm,
    marginLeft: -4,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.inkRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lip: {
    height: 22,
    marginTop: theme.spacing(2),
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
  },
}));
