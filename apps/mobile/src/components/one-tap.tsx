import { box, lift } from '../lib/surfaces';
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useT } from '../lib/i18n';
import { useOneTap } from '../lib/one-tap';
import { theme, themedStyles } from '../lib/theme';
import { BottomSheet } from './bottom-sheet';
import { Button, Toggle } from './ui';

/**
 * The one-tap switch, with the question it asks before arming: what a press
 * will do from now on, in a sentence. Not offered where the firm switched
 * quick trading off.
 */
export function OneTapSwitch(): React.ReactElement | null {
  const t = useT();
  const { allowed, armed, setArmed } = useOneTap();
  const [asking, setAsking] = useState(false);
  if (!allowed) return null;
  return (
    <View style={[styles.switchBox, armed ? styles.switchArmed : null]}>
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.switchTitle}>{t('oneTap.title')}</Text>
          <Text style={styles.switchHint}>{armed ? t('oneTap.on') : t('oneTap.off')}</Text>
        </View>
        <Toggle
          caution
          label={t('oneTap.title')}
          value={armed}
          onChange={(next) => {
            if (next) setAsking(true);
            else setArmed(false);
          }}
        />
      </View>
      <BottomSheet visible={asking} onClose={() => setAsking(false)}>
        <View style={styles.sheet}>
          <Text style={styles.sheetTitle}>⚡ {t('oneTap.title')}</Text>
          <Text style={styles.sheetText}>{t('oneTap.ask')}</Text>
          <Button
            label={t('oneTap.turnOn')}
            onPress={() => {
              setAsking(false);
              setArmed(true);
            }}
          />
          <Button label={t('common.cancel')} variant="quiet" onPress={() => setAsking(false)} />
        </View>
      </BottomSheet>
    </View>
  );
}

/**
 * What became of a one-tap order, over every screen: sending, opened (from
 * the server's answer, with its price), or refused in the server's words.
 * A success fades after a few seconds; a refusal stays until dismissed.
 */
export function OneTapNotice(): React.ReactElement | null {
  const t = useT();
  const { notice, dismiss, firstPress, confirmFirst, cancelFirst, lots } = useOneTap();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState(notice);
  useEffect(() => {
    setShown(notice);
    if (notice === null || notice.tone !== 'ok') return;
    const timer = setTimeout(dismiss, 4_000);
    return () => clearTimeout(timer);
  }, [notice, dismiss]);
  const buy = firstPress?.side === 'BUY';
  const question = (
    <BottomSheet visible={firstPress !== null} onClose={cancelFirst}>
      {firstPress === null ? null : (
        <View style={styles.sheet} accessibilityRole="alert">
          <Text style={styles.sheetTitle}>⚡ {t('oneTap.firstTitle')}</Text>
          <Text style={styles.sheetText}>
            {t('oneTap.firstBody', {
              side: t(buy ? 'common.BUY' : 'common.SELL'),
              lots,
              symbol: firstPress.symbol,
            })}
          </Text>
          <Button
            label={t('oneTap.firstSend', { side: t(buy ? 'common.BUY' : 'common.SELL') })}
            variant={buy ? 'buy' : 'danger'}
            onPress={confirmFirst}
          />
          <Button label={t('common.cancel')} variant="quiet" onPress={cancelFirst} />
        </View>
      )}
    </BottomSheet>
  );
  if (shown === null) return question;
  const tone =
    shown.tone === 'ok'
      ? theme.colors.positive
      : shown.tone === 'error'
        ? theme.colors.negative
        : theme.colors.accent;
  return (
    <>
      {question}
      <Pressable
        accessibilityRole="alert"
        onPress={dismiss}
        style={[styles.notice, { top: insets.top + 8 }]}
      >
        <View style={[styles.dot, { backgroundColor: tone }]} />
        <Text style={styles.noticeText}>{shown.text}</Text>
      </Pressable>
    </>
  );
}

const styles = themedStyles(() => ({
  switchBox: { ...box(), padding: theme.spacing(2), marginBottom: theme.spacing(1.5) },
  switchArmed: { backgroundColor: theme.colors.warningTint },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1.5) },
  switchTitle: { fontFamily: theme.font.bold, color: theme.colors.text, fontSize: theme.type.body },
  switchHint: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: 3,
  },
  notice: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 100,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: theme.control.lg,
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    paddingHorizontal: 18,
    paddingVertical: 14,
    ...lift(),
  },
  dot: { width: 10, height: 10, borderRadius: theme.radius.pill },
  sheet: { paddingHorizontal: theme.spacing(2) },
  sheetTitle: {
    fontFamily: theme.font.heavy,
    color: theme.colors.warning,
    fontSize: theme.type.heading,
  },
  sheetText: {
    fontFamily: theme.font.regular,
    color: theme.colors.text,
    fontSize: theme.type.body,
    lineHeight: 23,
    marginTop: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },
  noticeText: {
    flex: 1,
    fontFamily: theme.font.semibold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
}));
