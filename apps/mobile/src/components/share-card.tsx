import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Stop } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import {
  cardPoints,
  cardWhen,
  createPlatformDatafeed,
  groupThousands,
  splitSymbol,
  timeAgo,
  tradeCardLine,
  tradeCardWindow,
} from '@tp/chart-core';
import { tradeCardReturn } from '@tp/financial-core';
import { apiBaseUrl } from '../lib/api';
import { brandName, useBranding } from '../lib/branding';
import { NUMERIC_DIRECTION } from '../lib/direction';
import { useT } from '../lib/i18n';
import { fixPrice } from '../lib/price';
import { useSession } from '../lib/session';
import { theme } from '../lib/theme';
import { Icon } from './icons';
import { Logo, PRODUCT_NAME } from './logo';
import { Button } from './ui';

export interface SharedTrade {
  readonly symbol: string;
  readonly side: 'BUY' | 'SELL';
  readonly entryPrice: string;
  readonly exitPrice: string;
  readonly entryTime: string;
  readonly exitTime: string;
}

interface Spec {
  readonly pricePrecision: number;
  readonly marginRate: string;
}

const WIDTH = 340;
const CHART = 176;

/**
 * A closed trade as a picture, over the history, with the phone's own share
 * sheet behind the button. The web draws the same card
 * (`apps/web/src/lib/share-card.ts`). It carries a percentage and the prices,
 * never an amount, a size or an account.
 */
export function ShareTradeSheet({
  trade,
  leverage,
  onClose,
}: {
  trade: SharedTrade;
  leverage: number | null;
  onClose: () => void;
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const [spec, setSpec] = useState<Spec | null>(null);
  const [line, setLine] = useState<readonly number[]>([]);
  /** Until both answers are in, a picture would be of half a card. */
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const cardRef = useRef<View>(null);

  useEffect(() => {
    let live = true;
    const datafeed = createPlatformDatafeed(api);
    const readSpec = api
      .get<Spec>(`/symbols/${trade.symbol}`)
      .then((found) => (live ? setSpec(found) : undefined))
      .catch(() => undefined);
    const readBars = datafeed
      .resolutions()
      .then((served) => {
        const span = tradeCardWindow(
          Date.parse(trade.entryTime),
          Date.parse(trade.exitTime),
          served,
        );
        return datafeed.history(trade.symbol, span.resolution, span.fromMs, span.toMs);
      })
      .then((bars) => (live ? setLine(tradeCardLine(bars)) : undefined))
      // No bars is a card without its line, not a trade that cannot be shared.
      .catch(() => undefined);
    void Promise.all([readSpec, readBars]).then(() => (live ? setReady(true) : undefined));
    return () => {
      live = false;
    };
  }, [api, trade]);

  const share = async () => {
    setBusy(true);
    setNotice(null);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        setNotice(t('share.unavailable'));
        return;
      }
      const uri = await captureRef(cardRef, { format: 'png', quality: 1, result: 'tmpfile' });
      await Sharing.shareAsync(uri, { mimeType: 'image/png' });
    } catch {
      setNotice(t('share.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
      accessibilityLabel={t('share.title')}
    >
      <Pressable
        style={styles.backdrop}
        accessibilityLabel={t('common.cancel')}
        onPress={onClose}
      />
      <ScrollView
        contentContainerStyle={styles.centre}
        pointerEvents="box-none"
        showsVerticalScrollIndicator={false}
      >
        <View ref={cardRef} collapsable={false} style={styles.shot}>
          <ShareCard trade={trade} spec={spec} leverage={leverage} line={line} />
        </View>
        <Text style={styles.note}>{notice ?? t('share.private')}</Text>
        <View style={styles.actions}>
          <View style={{ flex: 1.4 }}>
            <Button
              label={t('share.share')}
              icon="share"
              busy={busy || !ready}
              onPress={() => void share()}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Button label={t('common.cancel')} variant="secondary" onPress={onClose} />
          </View>
        </View>
      </ScrollView>
    </Modal>
  );
}

const INK = '#131722';
const MUTED = '#5F6370';
const FAINT = '#8B8F9C';
const TILE = 'rgba(214, 212, 230, 0.6)';
const LETTERS = ['#1D4ED8', '#C2272E', '#9A4A06', '#1D4ED8', '#0B6F66', '#6D28D9', '#C2272E'];

/** Always light, whatever the app's theme: the picture is looked at somewhere else. */
function ShareCard({
  trade,
  spec,
  leverage,
  line,
}: {
  trade: SharedTrade;
  spec: Spec | null;
  leverage: number | null;
  line: readonly number[];
}): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const brand = brandName(useBranding(api), PRODUCT_NAME);
  const result = useMemo(() => tradeCardReturn(trade, spec, leverage), [trade, spec, leverage]);
  const tone = result.winning ? theme.colors.candleUp : theme.colors.candleDown;
  const { base, quote } = splitSymbol(trade.symbol);
  const ago = timeAgo(trade.exitTime, Date.now());
  const px = (value: string) => groupThousands(fixPrice(value, spec?.pricePrecision));
  const stroke = cardPoints(line, WIDTH, CHART - 24)
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${(p.y + 4).toFixed(1)}`)
    .join(' ');

  return (
    <LinearGradient colors={['#FFFFFF', '#FFFFFF', '#EEE9FA']} style={styles.card}>
      <View style={styles.pad}>
        <View style={styles.row}>
          <Icon name="history" color={MUTED} size={17} />
          <Text style={styles.when}>{cardWhen(trade.exitTime)}</Text>
        </View>
        <View style={[styles.row, { marginTop: 22, justifyContent: 'space-between' }]}>
          <Text style={styles.symbol}>
            {base}
            {quote === '' ? null : (
              <>
                <Text style={styles.slash}> / </Text>
                {quote}
              </>
            )}
          </Text>
          <View style={styles.tag}>
            <View style={[styles.tagFill, { backgroundColor: tone }]} />
            <Text style={[styles.tagText, { color: tone }]}>
              {t(trade.side === 'BUY' ? 'share.buy' : 'share.sell')}
            </Text>
          </View>
        </View>
        <Text style={styles.ago}>{t(`share.ago.${ago.unit}`, { n: ago.count })}</Text>
      </View>
      <View style={{ height: CHART }}>
        {stroke === '' ? null : (
          <Svg width={WIDTH} height={CHART}>
            <Defs>
              <SvgGradient id="shareWash" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={tone} stopOpacity={0.16} />
                <Stop offset="1" stopColor={tone} stopOpacity={0} />
              </SvgGradient>
            </Defs>
            <Path d={`${stroke} L${WIDTH} ${CHART} L0 ${CHART} Z`} fill="url(#shareWash)" />
            <Path d={stroke} fill="none" stroke={tone} strokeWidth={2.6} strokeLinejoin="round" />
          </Svg>
        )}
      </View>
      <View style={styles.pad}>
        <Text style={[styles.percent, { color: tone }]} numberOfLines={1} adjustsFontSizeToFit>
          {result.percent === '—' ? '—' : `${result.percent}%`}
        </Text>
        <Text style={styles.caption}>
          {result.leverage === null
            ? t('share.captionMove')
            : t('share.captionMargin', { leverage: result.leverage })}
        </Text>
        <View style={[styles.row, { gap: 10, marginTop: 14 }]}>
          <PriceBox label={t('share.entry')} value={px(trade.entryPrice)} out={false} />
          <PriceBox label={t('share.exit')} value={px(trade.exitPrice)} out />
        </View>
        <View style={[styles.box, styles.brand]}>
          <Logo size={32} />
          <Text style={styles.name}>
            {brand.toLowerCase() === PRODUCT_NAME.toLowerCase() ? (
              <>
                {'GoTrade'.split('').map((letter, index) => (
                  <Text key={index} style={{ color: LETTERS[index] ?? INK }}>
                    {letter}
                  </Text>
                ))}
                <Text style={{ color: FAINT }}>.io</Text>
              </>
            ) : (
              brand
            )}
          </Text>
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Text style={styles.siteLabel}>{t('share.tradeOn')}</Text>
            <Text style={styles.site} numberOfLines={1}>
              {/^[a-z]+:\/\/([^/:?#]+)/i.exec(apiBaseUrl())?.[1] ?? ''}
            </Text>
          </View>
        </View>
      </View>
    </LinearGradient>
  );
}

function PriceBox({
  label,
  value,
  out,
}: {
  label: string;
  value: string;
  out: boolean;
}): React.ReactElement {
  return (
    <View style={[styles.box, styles.row, { flex: 1, justifyContent: 'space-between' }]}>
      <View>
        <Text style={styles.boxLabel}>{label}</Text>
        <Text style={styles.boxValue}>{value}</Text>
      </View>
      <Svg width={20} height={20} viewBox="0 0 20 20">
        <Path
          d={out ? 'M3 17 17 3M7 3h10v10' : 'M17 3 3 17M3 7v10h10'}
          fill="none"
          stroke={INK}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(4, 6, 10, 0.72)',
  },
  centre: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  shot: { width: WIDTH, borderRadius: 28, overflow: 'hidden' },
  card: { width: WIDTH, paddingTop: 22, paddingBottom: 22 },
  pad: { paddingHorizontal: 22 },
  row: { flexDirection: 'row', alignItems: 'center' },
  when: { fontFamily: theme.font.medium, fontSize: 13, color: MUTED, marginLeft: 6 },
  symbol: { fontFamily: theme.font.semibold, fontSize: 24, color: INK },
  slash: { fontFamily: theme.font.medium, fontSize: 18, color: FAINT },
  tag: { borderRadius: 7, overflow: 'hidden', paddingHorizontal: 14, paddingVertical: 4 },
  tagFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0.12 },
  tagText: { fontFamily: theme.font.semibold, fontSize: 14 },
  ago: {
    fontFamily: theme.font.medium,
    fontSize: 15,
    color: '#41444E',
    alignSelf: 'flex-end',
    marginTop: 10,
    marginBottom: 6,
  },
  percent: {
    fontFamily: theme.font.monoHeavy,
    fontSize: 60,
    lineHeight: 66,
    // Over the foot of the chart's wash, as the line runs down into the figure.
    marginTop: -46,
    writingDirection: NUMERIC_DIRECTION,
  },
  caption: { fontFamily: theme.font.medium, fontSize: 12, color: MUTED },
  box: { backgroundColor: TILE, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  boxLabel: { fontFamily: theme.font.medium, fontSize: 13, color: MUTED },
  boxValue: {
    fontFamily: theme.font.monoBold,
    fontSize: 18,
    color: INK,
    marginTop: 2,
    writingDirection: NUMERIC_DIRECTION,
  },
  brand: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 8 },
  name: { fontFamily: theme.font.heavy, fontSize: 18, letterSpacing: -0.4, color: INK },
  siteLabel: { fontFamily: theme.font.medium, fontSize: 11, color: MUTED },
  site: { fontFamily: theme.font.bold, fontSize: 14, color: INK, marginTop: 1 },
  note: {
    fontFamily: theme.font.regular,
    fontSize: 12,
    color: '#D9DCE4',
    marginVertical: 14,
    textAlign: 'center',
  },
  actions: { flexDirection: 'row', gap: 10, width: WIDTH },
});
