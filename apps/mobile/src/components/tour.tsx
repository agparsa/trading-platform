import React, { useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from './icons';
import { useT } from '../lib/i18n';
import type { MessageKey } from '../lib/messages';
import { useTour } from '../lib/tour';
import { theme, themedStyles } from '../lib/theme';

interface Slide {
  readonly icon: IconName;
  readonly title: MessageKey;
  readonly body: MessageKey;
  /** What the slide shows, drawn small: a hint of the screen it describes. */
  readonly art: 'quotes' | 'ticket' | 'chart' | 'oneTap' | 'history';
}

const SLIDES: readonly Slide[] = [
  { icon: 'quotes', title: 'tour.quotes.title', body: 'tour.quotes.body', art: 'quotes' },
  { icon: 'trade', title: 'tour.ticket.title', body: 'tour.ticket.body', art: 'ticket' },
  { icon: 'chart', title: 'tour.chart.title', body: 'tour.chart.body', art: 'chart' },
  { icon: 'spark', title: 'tour.oneTap.title', body: 'tour.oneTap.body', art: 'oneTap' },
  { icon: 'history', title: 'tour.history.title', body: 'tour.history.body', art: 'history' },
];

/**
 * The tutorial: five slides on what each part of the app does. Swiped or
 * stepped; skipped at any time; shown again from Settings.
 */
export function Tour(): React.ReactElement | null {
  const t = useT();
  const { visible, finish } = useTour();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const pager = useRef<ScrollView>(null);
  const [page, setPage] = useState(0);
  // The pager's height, so each slide fills it and centres its content.
  const [height, setHeight] = useState(0);
  if (!visible) return null;
  const last = page === SLIDES.length - 1;
  const go = (next: number) => {
    setPage(next);
    pager.current?.scrollTo({ x: next * width, animated: true });
  };

  return (
    <Modal visible animationType="fade" onRequestClose={finish} statusBarTranslucent>
      <View
        style={[styles.screen, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 }]}
      >
        <View style={styles.top}>
          <Text style={styles.step}>
            {page + 1} / {SLIDES.length}
          </Text>
          <Pressable accessibilityRole="button" onPress={finish} hitSlop={12}>
            <Text style={styles.skip}>{t('tour.skip')}</Text>
          </Pressable>
        </View>
        <ScrollView
          ref={pager}
          horizontal
          pagingEnabled
          style={{ flex: 1 }}
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={(event: NativeSyntheticEvent<NativeScrollEvent>) =>
            setPage(Math.round(event.nativeEvent.contentOffset.x / width))
          }
        >
          {SLIDES.map((slide) => (
            <View
              key={slide.title}
              style={[styles.slide, { width, height: height > 0 ? height : undefined }]}
            >
              <View style={styles.art}>
                <Art kind={slide.art} />
              </View>
              <View style={styles.badge}>
                <Icon name={slide.icon} color={theme.colors.accent} size={22} />
              </View>
              <Text style={styles.title}>{t(slide.title)}</Text>
              <Text style={styles.body}>{t(slide.body)}</Text>
            </View>
          ))}
        </ScrollView>
        <View style={styles.dots}>
          {SLIDES.map((slide, index) => (
            <View key={slide.title} style={[styles.dot, index === page ? styles.dotOn : null]} />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => (last ? finish() : go(page + 1))}
          style={({ pressed }) => [styles.next, pressed ? { opacity: 0.85 } : null]}
        >
          <Text style={styles.nextText}>{last ? t('tour.done') : t('tour.next')}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

/** A small, schematic picture of the screen a slide describes. Not data. */
function Art({ kind }: { kind: Slide['art'] }): React.ReactElement {
  const t = useT();
  if (kind === 'quotes') {
    return (
      <View style={styles.mock}>
        {['EURUSD', 'XAUUSD', 'BTCUSD'].map((code) => (
          <View key={code} style={styles.mockRow}>
            <View style={styles.mockDot} />
            <Text style={styles.mockCode}>{code}</Text>
            <View style={{ flex: 1 }} />
            <View style={[styles.mockTile, { backgroundColor: theme.colors.sellTint }]}>
              <Text style={[styles.mockTileText, { color: theme.colors.negative }]}>
                {t('common.SELL')}
              </Text>
            </View>
            <View style={[styles.mockTile, { backgroundColor: theme.colors.buyTint }]}>
              <Text style={[styles.mockTileText, { color: theme.colors.positive }]}>
                {t('common.BUY')}
              </Text>
            </View>
          </View>
        ))}
      </View>
    );
  }
  if (kind === 'ticket') {
    return (
      <View style={styles.mock}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View
            style={[
              styles.mockSide,
              { backgroundColor: theme.colors.sellTint, borderColor: theme.colors.negative },
            ]}
          >
            <Text style={[styles.mockTileText, { color: theme.colors.negative }]}>
              {t('common.SELL')}
            </Text>
          </View>
          <View
            style={[
              styles.mockSide,
              { backgroundColor: theme.colors.positive, borderColor: theme.colors.positive },
            ]}
          >
            <Text style={[styles.mockTileText, { color: '#FFFFFF' }]}>{t('common.BUY')}</Text>
          </View>
        </View>
        {['SL', 'TP'].map((label) => (
          <View key={label} style={styles.mockField}>
            <Text style={styles.mockFieldText}>{label}</Text>
          </View>
        ))}
      </View>
    );
  }
  if (kind === 'chart') {
    return (
      <View style={[styles.mock, { height: 120, justifyContent: 'center' }]}>
        <View style={[styles.mockLine, { borderColor: theme.colors.profit, top: 24 }]}>
          <Text style={[styles.mockTag, { backgroundColor: theme.colors.profit }]}>#1 TP</Text>
        </View>
        <View
          style={[
            styles.mockLine,
            { borderColor: theme.colors.positive, top: 58, borderStyle: 'solid' },
          ]}
        >
          <Text style={[styles.mockTag, { backgroundColor: theme.colors.positive }]}>#1 BUY</Text>
        </View>
        <View style={[styles.mockLine, { borderColor: theme.colors.negative, top: 92 }]}>
          <Text style={[styles.mockTag, { backgroundColor: theme.colors.negative }]}>#1 SL</Text>
        </View>
      </View>
    );
  }
  if (kind === 'oneTap') {
    return (
      <View style={[styles.mock, { flexDirection: 'row', gap: 8 }]}>
        {(['SELL', 'BUY'] as const).map((side) => (
          <View
            key={side}
            style={[
              styles.mockSide,
              {
                borderColor: theme.colors.warning,
                backgroundColor: side === 'BUY' ? theme.colors.buyTint : theme.colors.sellTint,
              },
            ]}
          >
            <Text
              style={[
                styles.mockTileText,
                { color: side === 'BUY' ? theme.colors.positive : theme.colors.negative },
              ]}
            >
              ⚡ {t(side === 'BUY' ? 'common.BUY' : 'common.SELL')}
            </Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={styles.mock}>
      <View style={styles.mockBar}>
        <View style={{ flex: 3, backgroundColor: theme.colors.profit }} />
        <View style={{ flex: 2, backgroundColor: theme.colors.negative }} />
      </View>
      {[true, false, true].map((up, index) => (
        <View
          key={index}
          style={[
            styles.mockRow,
            {
              borderLeftWidth: 3,
              borderLeftColor: up ? theme.colors.profit : theme.colors.negative,
              paddingLeft: 8,
            },
          ]}
        >
          <Text style={styles.mockCode}>{['XAUUSD', 'EURUSD', 'BTCUSD'][index]}</Text>
          <View style={{ flex: 1 }} />
          <View
            style={[
              styles.mockPill,
              { backgroundColor: up ? theme.colors.profitTint : theme.colors.sellTint },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: theme.colors.background },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing(2.5),
  },
  step: { fontFamily: theme.font.mono, color: theme.colors.textFaint, fontSize: theme.type.label },
  skip: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
  },
  slide: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.spacing(4) },
  art: { width: '100%', maxWidth: 320, marginBottom: theme.spacing(4) },
  badge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing(2),
  },
  title: {
    fontFamily: theme.font.heavy,
    color: theme.colors.text,
    fontSize: theme.type.display - 4,
    textAlign: 'center',
  },
  body: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.body,
    lineHeight: 23,
    textAlign: 'center',
    marginTop: theme.spacing(1.25),
    maxWidth: 320,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    marginVertical: theme.spacing(2),
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.borderStrong },
  dotOn: { width: 20, backgroundColor: theme.colors.accent },
  next: {
    marginHorizontal: theme.spacing(2.5),
    minHeight: theme.control.lg,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextText: { fontFamily: theme.font.bold, color: '#FFFFFF', fontSize: theme.type.body },
  mock: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing(1.5),
    gap: 8,
  },
  mockRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 30 },
  mockDot: { width: 18, height: 18, borderRadius: 9, backgroundColor: theme.colors.surfaceRaised },
  mockCode: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.small },
  mockTile: {
    width: 58,
    height: 26,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mockTileText: { fontFamily: theme.font.heavy, fontSize: theme.type.caption, letterSpacing: 0.8 },
  mockSide: {
    flex: 1,
    height: 48,
    borderRadius: theme.radius.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mockField: {
    height: 34,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceSunken,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  mockFieldText: {
    fontFamily: theme.font.semibold,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
  },
  mockLine: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderTopWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'flex-end',
  },
  mockTag: {
    marginTop: -10,
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.caption,
    color: '#FFFFFF',
    borderRadius: 4,
    paddingHorizontal: 6,
    overflow: 'hidden',
  },
  mockBar: {
    flexDirection: 'row',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    gap: 2,
    marginBottom: 4,
  },
  mockPill: { width: 52, height: 18, borderRadius: 4 },
}));
