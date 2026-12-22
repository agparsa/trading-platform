import { cardPoints } from '@tp/chart-core';

/** Everything on a share card, already in words. No amount, size or account is among them. */
export interface ShareCardData {
  readonly base: string;
  readonly quote: string;
  readonly sideWord: string;
  readonly ago: string;
  readonly when: string;
  readonly percent: string;
  readonly winning: boolean;
  readonly caption: string;
  readonly entryLabel: string;
  readonly exitLabel: string;
  readonly entry: string;
  readonly exit: string;
  readonly line: readonly number[];
  readonly brand: string;
  readonly siteLabel: string;
  readonly site: string;
}

export const CARD_WIDTH = 372;
export const CARD_HEIGHT = 600;
/** Drawn at three times its size, so the picture is sharp wherever it is posted. */
export const CARD_SCALE = 3;

const INK = '#131722';
const MUTED = '#5F6370';
const FAINT = '#8B8F9C';
const WIN = '#089981';
const LOSS = '#F23645';
const TILE = 'rgba(214, 212, 230, 0.5)';
const LETTERS = ['#1D4ED8', '#C2272E', '#9A4A06', '#1D4ED8', '#0B6F66', '#6D28D9', '#C2272E'];
const WORDS = '"Inter Variable", Inter, sans-serif';
const FIGURES = '"Barlow Semi Condensed", sans-serif';
export const CARD_FONTS = [
  `500 14px ${WORDS}`,
  `600 25px ${WORDS}`,
  `700 15px ${WORDS}`,
  `800 20px ${WORDS}`,
  `600 19px ${FIGURES}`,
  `700 66px ${FIGURES}`,
];

const PAD = 24;
const RIGHT = CARD_WIDTH - PAD;

/**
 * The card, always light whatever the terminal's theme: a picture is looked at
 * somewhere else, by somebody who did not choose this one's.
 */
export function drawShareCard(
  ctx: CanvasRenderingContext2D,
  card: ShareCardData,
  logo: CanvasImageSource | null,
): void {
  const tone = card.winning ? WIN : LOSS;
  const text = (
    value: string,
    x: number,
    y: number,
    font: string,
    colour: string,
    align: CanvasTextAlign = 'left',
  ) => {
    ctx.font = font;
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
    return ctx.measureText(value).width;
  };
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  };

  ctx.save();
  ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  ctx.direction = 'ltr';
  ctx.beginPath();
  ctx.roundRect(0, 0, CARD_WIDTH, CARD_HEIGHT, 28);
  ctx.clip();

  const page = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
  page.addColorStop(0, '#FFFFFF');
  page.addColorStop(0.5, '#FFFFFF');
  page.addColorStop(1, '#EEE9FA');
  ctx.fillStyle = page;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  const glow = ctx.createRadialGradient(
    CARD_WIDTH * 0.7,
    CARD_HEIGHT,
    0,
    CARD_WIDTH * 0.7,
    CARD_HEIGHT,
    300,
  );
  glow.addColorStop(0, 'rgba(190, 172, 240, 0.35)');
  glow.addColorStop(1, 'rgba(190, 172, 240, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // When it closed.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = MUTED;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(33, 40, 8, 0, Math.PI * 2);
  ctx.moveTo(33, 35.5);
  ctx.lineTo(33, 40);
  ctx.lineTo(36, 42);
  ctx.stroke();
  text(card.when, 48, 45, `500 14px ${WORDS}`, MUTED);

  // What was traded, and which way.
  let x = PAD + text(card.base, PAD, 108, `600 25px ${WORDS}`, INK);
  if (card.quote !== '') {
    x += text(' / ', x, 107, `500 19px ${WORDS}`, FAINT);
    text(card.quote, x, 108, `600 25px ${WORDS}`, INK);
  }
  ctx.font = `600 14px ${WORDS}`;
  const tag = ctx.measureText(card.sideWord).width + 30;
  ctx.globalAlpha = 0.12;
  box(RIGHT - tag, 84, tag, 28, 7, tone);
  ctx.globalAlpha = 1;
  text(card.sideWord, RIGHT - tag / 2, 103, `600 14px ${WORDS}`, tone, 'center');
  text(card.ago, RIGHT, 140, `500 16px ${WORDS}`, '#41444E', 'right');

  // The market across the trade.
  const points = cardPoints(card.line, CARD_WIDTH, 184).map((p) => ({ x: p.x, y: p.y + 168 }));
  if (points.length > 0) {
    const trace = () => {
      ctx.beginPath();
      points.forEach((p, index) => (index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    };
    trace();
    ctx.lineTo(CARD_WIDTH, 440);
    ctx.lineTo(0, 440);
    ctx.closePath();
    const wash = ctx.createLinearGradient(0, 168, 0, 440);
    const [r, g, b] = card.winning ? [8, 153, 129] : [242, 54, 69];
    wash.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.16)`);
    wash.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = wash;
    ctx.fill();
    trace();
    ctx.strokeStyle = tone;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  // The result.
  text(card.percent, 22, 398, `700 66px ${FIGURES}`, tone);
  text(card.caption, PAD, 422, `500 13px ${WORDS}`, MUTED);

  // In and out.
  const width = (CARD_WIDTH - PAD * 2 - 12) / 2;
  const tile = (left: number, label: string, value: string, out: boolean) => {
    box(left, 440, width, 72, 16, TILE);
    text(label, left + 16, 468, `500 14px ${WORDS}`, MUTED);
    text(value, left + 16, 494, `600 19px ${FIGURES}`, INK);
    const cx = left + width - 26;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx - 9, 485);
    ctx.lineTo(cx + 9, 467);
    if (out) {
      ctx.moveTo(cx - 4, 467);
      ctx.lineTo(cx + 9, 467);
      ctx.lineTo(cx + 9, 480);
    } else {
      ctx.moveTo(cx - 9, 472);
      ctx.lineTo(cx - 9, 485);
      ctx.lineTo(cx + 4, 485);
    }
    ctx.stroke();
  };
  tile(PAD, card.entryLabel, card.entry, false);
  tile(PAD + width + 12, card.exitLabel, card.exit, true);

  // Whose platform.
  box(PAD, 524, CARD_WIDTH - PAD * 2, 64, 16, TILE);
  if (logo !== null) ctx.drawImage(logo, 40, 540, 32, 32);
  let at = 80;
  const heavy = `800 20px ${WORDS}`;
  if (card.brand.toLowerCase() === 'gotrade.io') {
    'GoTrade'.split('').forEach((letter, index) => {
      at += text(letter, at, 563, heavy, LETTERS[index] ?? INK);
    });
    text('.io', at, 563, heavy, FAINT);
  } else {
    text(card.brand, at, 563, heavy, INK);
  }
  text(card.siteLabel, RIGHT - 16, 550, `500 12px ${WORDS}`, MUTED, 'right');
  text(card.site, RIGHT - 16, 572, `700 15px ${WORDS}`, INK, 'right');
  ctx.restore();
}
