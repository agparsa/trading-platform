'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  cardWhen,
  groupThousands,
  splitSymbol,
  timeAgo,
  tradeCardLine,
  type ChartBar,
} from '@tp/chart-core';
import { tradeCardReturn } from '@tp/financial-core';
import { useBrandName } from '@/lib/branding';
import { price as formatPrice } from '@/lib/format';
import { useResolutions, useTradeCardBars, type SymbolRow, type TradeRow } from '@/lib/queries';
import {
  CARD_FONTS,
  CARD_HEIGHT,
  CARD_SCALE,
  CARD_WIDTH,
  drawShareCard,
  type ShareCardData,
} from '@/lib/share-card';
import { useT } from '@/lib/use-locale';

/**
 * A closed trade as a picture to post.
 *
 * It says what was traded, which way, from where to where, and the result as a
 * percentage — and never an amount, a size or an account. A trader showing a
 * trade is not showing their balance, so nothing on the card can be turned
 * back into one.
 */
export function ShareTradeButton({
  trade,
  symbols,
  leverage,
}: {
  trade: TradeRow;
  symbols: readonly SymbolRow[];
  leverage: number | null;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        data-testid="share-trade"
        aria-label={t('share.open', { symbol: trade.symbol })}
        title={t('share.open', { symbol: trade.symbol })}
        onClick={() => setOpen(true)}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-terminal-muted transition-colors hover:bg-terminal-raised hover:text-terminal-accent"
      >
        <svg
          aria-hidden
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 15V4M8 7.5 12 4l4 3.5M6 11.5V18a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6.5" />
        </svg>
      </button>
      {open ? (
        <ShareCardDialog
          trade={trade}
          spec={symbols.find((symbol) => symbol.code === trade.symbol) ?? null}
          leverage={leverage}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ShareCardDialog({
  trade,
  spec,
  leverage,
  onClose,
}: {
  trade: TradeRow;
  spec: SymbolRow | null;
  leverage: number | null;
  onClose: () => void;
}) {
  const t = useT();
  const brand = useBrandName();
  const served = useResolutions();
  const bars = useTradeCardBars(trade, served.data);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const card = useMemo<ShareCardData>(() => {
    const result = tradeCardReturn(trade, spec, leverage);
    const ago = timeAgo(trade.exitTime, Date.now());
    const px = (value: string) => groupThousands(formatPrice(value, spec?.pricePrecision ?? 2));
    return {
      ...splitSymbol(trade.symbol),
      sideWord: t(trade.side === 'BUY' ? 'share.buy' : 'share.sell'),
      ago: t(`share.ago.${ago.unit}`, { n: ago.count }),
      when: cardWhen(trade.exitTime),
      percent: result.percent === '—' ? '—' : `${result.percent}%`,
      winning: result.winning,
      caption:
        result.leverage === null
          ? t('share.captionMove')
          : t('share.captionMargin', { leverage: result.leverage }),
      entryLabel: t('share.entry'),
      exitLabel: t('share.exit'),
      entry: px(trade.entryPrice),
      exit: px(trade.exitPrice),
      line: tradeCardLine((bars.data ?? []) as ChartBar[]),
      brand,
      siteLabel: t('share.tradeOn'),
      site: window.location.host,
    };
  }, [trade, spec, leverage, bars.data, brand, t]);

  // Escape closes the card and only the card: caught before the terminal's own keys.
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    const ctx = canvasRef.current?.getContext?.('2d') ?? null;
    if (ctx === null) return;
    // A canvas draws with whatever is loaded, so the faces and the mark come first.
    const fonts = Promise.all(CARD_FONTS.map((font) => document.fonts.load(font))).catch(() => []);
    void Promise.all([loadLogo(), fonts]).then(([logo]) => {
      if (!live) return;
      ctx.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0);
      drawShareCard(ctx, card, logo);
      setDrawn(true);
    });
    return () => {
      live = false;
    };
  }, [card]);

  const picture = () =>
    new Promise<Blob>((resolve, reject) => {
      const canvas = canvasRef.current;
      if (canvas === null) return reject(new Error('no canvas'));
      canvas.toBlob(
        (blob) => (blob === null ? reject(new Error('no picture')) : resolve(blob)),
        'image/png',
      );
    });
  const filename = `${trade.symbol}-${trade.exitTime.slice(0, 10)}.png`;

  const download = async () => {
    try {
      const url = URL.createObjectURL(await picture());
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice(t('share.downloaded'));
    } catch {
      setNotice(t('share.failed'));
    }
  };
  const copy = async () => {
    try {
      // The promise itself, not its result: Safari ends the gesture at the first await.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })]);
      setNotice(t('share.copied'));
    } catch {
      setNotice(t('share.copyFailed'));
    }
  };
  const canShare = useMemo(() => {
    try {
      return (
        navigator.canShare?.({
          files: [new File([''], 'card.png', { type: 'image/png' })],
        }) === true
      );
    } catch {
      return false;
    }
  }, []);
  const share = async () => {
    try {
      await navigator.share({
        files: [new File([await picture()], filename, { type: 'image/png' })],
      });
    } catch (error) {
      // Closing the system's sheet is an answer, not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setNotice(t('share.failed'));
      }
    }
  };

  const quiet =
    'tp-btn flex-1 rounded-md border border-terminal-border bg-terminal-raised px-3 py-2 text-xs font-semibold text-terminal-text disabled:opacity-50';

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('share.title')}
        data-testid="share-card"
        className="tp-menu-in my-auto w-full max-w-sm rounded-2xl border border-terminal-border bg-terminal-surface p-4 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-terminal-text">{t('share.title')}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={t('share.close')}
            className="flex h-8 w-8 items-center justify-center rounded-md text-terminal-muted hover:bg-terminal-raised hover:text-terminal-text"
          >
            ×
          </button>
        </header>
        <canvas
          ref={canvasRef}
          data-testid="share-canvas"
          data-drawn={drawn}
          width={CARD_WIDTH * CARD_SCALE}
          height={CARD_HEIGHT * CARD_SCALE}
          role="img"
          aria-label={t('share.describe', {
            symbol: trade.symbol,
            side: card.sideWord,
            percent: card.percent,
            entry: card.entry,
            exit: card.exit,
          })}
          className="mx-auto block h-auto w-full shadow-lg"
          // The card's own corners, whatever size it is shown at.
          style={{ borderRadius: `${(28 / CARD_WIDTH) * 100}% / ${(28 / CARD_HEIGHT) * 100}%` }}
        />
        <p className="my-2 text-center text-caption text-terminal-muted" role="status">
          {notice ?? t('share.private')}
        </p>
        <div className="flex gap-2">
          {canShare ? (
            <button
              type="button"
              disabled={!drawn}
              onClick={() => void share()}
              className="tp-btn tp-glow-accent flex-1 rounded-md bg-terminal-accent px-3 py-2 text-xs font-semibold text-terminal-bg disabled:opacity-50"
            >
              {t('share.share')}
            </button>
          ) : null}
          <button
            type="button"
            disabled={!drawn}
            onClick={() => void download()}
            className={
              canShare
                ? quiet
                : 'tp-btn tp-glow-accent flex-1 rounded-md bg-terminal-accent px-3 py-2 text-xs font-semibold text-terminal-bg disabled:opacity-50'
            }
          >
            {t('share.download')}
          </button>
          <button type="button" disabled={!drawn} onClick={() => void copy()} className={quiet}>
            {t('share.copy')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The mark, or nothing: a card without it is still a card. */
function loadLogo(): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = '/icon.svg';
  });
}
