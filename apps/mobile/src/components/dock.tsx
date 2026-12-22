import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { BottomTabBarProps } from 'expo-router/build/react-navigation/bottom-tabs';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './icons';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { currentScheme, theme, themedStyles, withAlpha } from '../lib/theme';

const native = Platform.OS !== 'web';

const DOCK_HEIGHT = 64;
/** The dock's distance from the screen's foot, where the phone leaves none itself. */
const DOCK_FOOT = 10;

/** What a tab's content must leave clear at its foot, for the dock floating over it. */
export function useDockSpace(): number {
  const insets = useSafeAreaInsets();
  return DOCK_HEIGHT + Math.max(insets.bottom, DOCK_FOOT) + 16;
}

export interface DockTab {
  readonly name: string;
  readonly label: string;
  readonly icon: IconName;
}

/**
 * The app's bottom bar: a piece of the same ink as the stage, floating over
 * the foot of the sheet, with a lit block that travels to the chosen tab's
 * icon — stretching as it goes, settling as it lands. The page fades out
 * beneath it, so a list runs under rather than stopping short.
 *
 * Only the five tabs are drawn; the routes reached from More are tabs to the
 * router but not to the person. With reduce-motion on the block moves without
 * travelling.
 */
export function Dock({
  state,
  navigation,
  insets,
  tabs,
  pageOf,
}: BottomTabBarProps & {
  tabs: readonly DockTab[];
  /** What colour the screen behind is, so it fades out into itself. */
  pageOf: (route: string | undefined) => 'background' | 'surface';
}): React.ReactElement {
  const still = useReducedMotion();
  const [width, setWidth] = useState(0);
  const focusedName = state.routes[state.index]?.name;
  const index = tabs.findIndex((tab) => tab.name === focusedName);
  // A route reached from More keeps More lit: that is where it lives.
  const lit = index === -1 ? tabs.length - 1 : index;
  const position = useRef(new Animated.Value(lit)).current;
  const stretch = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (still) {
      position.setValue(lit);
      return;
    }
    Animated.parallel([
      Animated.spring(position, {
        toValue: lit,
        friction: 9,
        tension: 95,
        useNativeDriver: native,
      }),
      Animated.sequence([
        Animated.timing(stretch, { toValue: 1.3, duration: 110, useNativeDriver: native }),
        Animated.spring(stretch, { toValue: 1, friction: 5, useNativeDriver: native }),
      ]),
    ]).start();
  }, [lit, position, still, stretch]);

  const slot = tabs.length === 0 ? 0 : width / tabs.length;
  const page = theme.colors[pageOf(focusedName)];

  return (
    <View
      pointerEvents="box-none"
      style={[styles.outer, { paddingBottom: Math.max(insets.bottom, DOCK_FOOT) }]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={[withAlpha(page, 0), page, page]}
        locations={[0, 0.5, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={styles.dock}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width - 14)}
        accessibilityRole="tablist"
      >
        {width === 0 ? null : (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.block,
              {
                left: 6 + (slot - BLOCK) / 2,
                transform: [{ translateX: Animated.multiply(position, slot) }, { scaleX: stretch }],
              },
            ]}
          />
        )}
        {tabs.map((tab, i) => {
          const route = state.routes.find((candidate) => candidate.name === tab.name);
          return (
            <DockButton
              key={tab.name}
              tab={tab}
              active={i === lit}
              still={still}
              onPress={() => {
                if (route === undefined) return;
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                // Lit is not the same as shown: on a screen reached from More, More
                // is lit and pressing it must still go back to More itself.
                if (route.name !== focusedName && !event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

function DockButton({
  tab,
  active,
  still,
  onPress,
}: {
  tab: DockTab;
  active: boolean;
  still: boolean;
  onPress: () => void;
}): React.ReactElement {
  /** The icon hops as the block arrives under it: the answer to the press. */
  const hop = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!active || still) return;
    hop.setValue(0.7);
    Animated.spring(hop, {
      toValue: 1,
      friction: 4,
      tension: 140,
      useNativeDriver: native,
    }).start();
  }, [active, hop, still]);
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
      onPress={onPress}
      style={styles.tab}
    >
      <Animated.View style={[styles.icon, { transform: [{ scale: hop }] }]}>
        <Icon
          name={tab.icon}
          size={21}
          color={active ? theme.colors.onAccent : theme.colors.inkMuted}
        />
      </Animated.View>
      <Text numberOfLines={1} style={[styles.label, active ? styles.labelActive : null]}>
        {tab.label}
      </Text>
    </Pressable>
  );
}

const BLOCK = 50;

const styles = themedStyles(() => ({
  outer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: theme.spacing(1.5),
    paddingTop: theme.spacing(3),
  },
  dock: {
    flexDirection: 'row',
    height: DOCK_HEIGHT,
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: theme.colors.inkRule,
    backgroundColor: currentScheme() === 'light' ? theme.colors.ink : theme.colors.inkLit,
    paddingHorizontal: 6,
    boxShadow:
      currentScheme() === 'light'
        ? `0px 14px 30px -10px ${withAlpha(theme.colors.ink, 0.5)}`
        : '0px 14px 30px -8px rgba(0,0,0,0.75)',
  },
  block: {
    position: 'absolute',
    top: 7,
    width: BLOCK,
    height: 30,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.accent,
  },
  tab: { flex: 1, alignItems: 'center', paddingTop: 7 },
  icon: { height: 30, justifyContent: 'center' },
  label: {
    fontFamily: theme.font.medium,
    color: theme.colors.inkMuted,
    fontSize: theme.type.caption,
    marginTop: 2,
  },
  labelActive: { fontFamily: theme.font.bold, color: theme.colors.inkText },
}));
