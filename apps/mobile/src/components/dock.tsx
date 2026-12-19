import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, Text, View } from 'react-native';
import type { BottomTabBarProps } from 'expo-router/build/react-navigation/bottom-tabs';
import { Icon, type IconName } from './icons';
import { useReducedMotion } from '../lib/use-reduced-motion';
import { currentScheme, theme, themedStyles, withAlpha } from '../lib/theme';

const native = Platform.OS !== 'web';

export interface DockTab {
  readonly name: string;
  readonly label: string;
  readonly icon: IconName;
}

/**
 * The app's bottom bar, drawn as a dock: an inset panel with rounded corners,
 * lifted off the page's edge, and a lit block that glides to the chosen tab.
 * The icon and label of the chosen tab take the signal colour; the others are
 * quiet. Only the five tabs are drawn; the routes reached from More are tabs
 * to the router but not to the person.
 *
 * The block slides on a spring when a tab is pressed — the one motion here,
 * and it answers the press. With reduce-motion on it moves without travelling.
 */
export function Dock({
  state,
  navigation,
  insets,
  tabs,
}: BottomTabBarProps & { tabs: readonly DockTab[] }): React.ReactElement {
  const still = useReducedMotion();
  const [width, setWidth] = useState(0);
  const focusedName = state.routes[state.index]?.name;
  const index = tabs.findIndex((tab) => tab.name === focusedName);
  // A route reached from More keeps More lit: that is where it lives.
  const lit = index === -1 ? tabs.length - 1 : index;
  const position = useRef(new Animated.Value(lit)).current;

  useEffect(() => {
    if (still) {
      position.setValue(lit);
      return;
    }
    Animated.spring(position, {
      toValue: lit,
      friction: 10,
      tension: 110,
      useNativeDriver: native,
    }).start();
  }, [lit, position, still]);

  const slot = tabs.length === 0 ? 0 : width / tabs.length;

  return (
    <View style={[styles.outer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View
        style={styles.dock}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width - 12)}
        accessibilityRole="tablist"
      >
        {width === 0 ? null : (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.light,
              {
                width: slot - 8,
                transform: [
                  {
                    translateX: position.interpolate({
                      inputRange: tabs.map((_, i) => i),
                      outputRange: tabs.map((_, i) => i * slot + 4),
                    }),
                  },
                ],
              },
            ]}
          >
            <View style={styles.lightBar} />
          </Animated.View>
        )}
        {tabs.map((tab, i) => {
          const active = i === lit;
          const route = state.routes.find((candidate) => candidate.name === tab.name);
          return (
            <Pressable
              key={tab.name}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={tab.label}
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
              style={styles.tab}
            >
              <Icon
                name={tab.icon}
                size={22}
                color={active ? theme.colors.accent : theme.colors.textFaint}
              />
              <Text numberOfLines={1} style={[styles.label, active ? styles.labelActive : null]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  outer: {
    backgroundColor: theme.colors.background,
    paddingHorizontal: theme.spacing(1.5),
    paddingTop: theme.spacing(0.75),
  },
  dock: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg + 6,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: 6,
    boxShadow:
      currentScheme() === 'light'
        ? `0px 10px 28px -12px ${withAlpha(theme.colors.shadow, 0.3)}, 0px 1px 3px ${withAlpha(theme.colors.shadow, 0.06)}`
        : '0px 12px 30px -10px rgba(0,0,0,0.6)',
  },
  light: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: 6,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.accentTint,
    borderWidth: 1,
    borderColor: withAlpha(theme.colors.accent, 0.22),
    alignItems: 'center',
  },
  lightBar: {
    width: 22,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: theme.colors.accent,
    // The lit tab's bar glows a little, as the web's live dot does.
    boxShadow: `0px 2px 10px ${withAlpha(theme.colors.accent, 0.9)}`,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    gap: 3,
  },
  label: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textFaint,
    fontSize: theme.type.caption,
  },
  labelActive: { fontFamily: theme.font.bold, color: theme.colors.accent },
}));
