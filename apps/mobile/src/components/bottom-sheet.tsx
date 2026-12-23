import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../lib/i18n';
import { theme, themedStyles } from '../lib/theme';
import { useReducedMotion } from '../lib/use-reduced-motion';

const NATIVE = Platform.OS !== 'web';

/**
 * A sheet from the foot of the screen: the page dims where it is, the sheet
 * springs up over it, and it goes the way it came — by the ✕ of the back key,
 * a press on the page, or a pull on its handle past a third of its height.
 *
 * What it showed stays on it while it leaves, though its owner has already
 * let go of it.
 */
export function BottomSheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}): React.ReactElement | null {
  const t = useT();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { height: screen } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const [height, setHeight] = useState(420);
  const heightRef = useRef(height);
  heightRef.current = height;
  const open = useRef(new Animated.Value(0)).current;
  const pull = useRef(new Animated.Value(0)).current;
  const last = useRef(children);
  if (visible) last.current = children;
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      pull.setValue(0);
      if (still) open.setValue(1);
      else
        Animated.spring(open, {
          toValue: 1,
          friction: 11,
          tension: 85,
          useNativeDriver: NATIVE,
        }).start();
      return;
    }
    if (still) {
      open.setValue(0);
      setMounted(false);
      return;
    }
    Animated.timing(open, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.quad),
      useNativeDriver: NATIVE,
    }).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [open, pull, still, visible]);

  const drag = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) =>
        gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
      onPanResponderMove: (_event, gesture) => pull.setValue(Math.max(0, gesture.dy)),
      onPanResponderRelease: (_event, gesture) => {
        if (gesture.dy > heightRef.current / 3 || gesture.vy > 1) {
          close.current();
          return;
        }
        Animated.spring(pull, { toValue: 0, friction: 9, useNativeDriver: NATIVE }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(pull, { toValue: 0, friction: 9, useNativeDriver: NATIVE }).start();
      },
    }),
  ).current;

  if (!mounted) return null;
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={onClose}
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: open }]} />
      {/* A field on the sheet must stay above the keyboard. The view measures how
          much of itself the keyboard covers, so a window the phone has already
          made room in is not pushed twice. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable
          style={{ flex: 1 }}
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel')}
          onPress={onClose}
        />
        <Animated.View
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          style={[
            styles.sheet,
            {
              maxHeight: Math.round(screen * 0.82),
              paddingBottom: Math.max(insets.bottom, 12) + theme.spacing(1),
              transform: [
                {
                  translateY: Animated.add(
                    open.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }),
                    pull,
                  ),
                },
              ],
            },
          ]}
        >
          {/* Below the sheet, so its spring never shows the page under it. */}
          <View pointerEvents="none" style={styles.foot} />
          <View {...drag.panHandlers} style={styles.handleArea}>
            <View style={styles.handle} />
          </View>
          {last.current}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  scrim: { backgroundColor: theme.colors.scrim },
  sheet: {
    // No taller than what the keyboard leaves, whatever is on it.
    flexShrink: 1,
    backgroundColor: theme.colors.surface,
    borderTopLeftRadius: theme.radius.xl,
    borderTopRightRadius: theme.radius.xl,
  },
  foot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -60,
    height: 61,
    backgroundColor: theme.colors.surface,
  },
  handleArea: { alignItems: 'center', paddingTop: 10, paddingBottom: 14 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: theme.colors.borderStrong },
}));
