import type { StyleSheet } from 'react-native';

/**
 * Two palettes over one ink (docs/uiux.md §4l).
 *
 * Every screen opens on the **ink** — the dark tile the mark is drawn on — with
 * the one live figure that screen is for, and a sheet of the page's colour laid
 * over it holding the work. The ink is the same by day and by night; the sheet
 * is white by day and ink-blue at night.
 *
 * One signal colour marks what can be pressed and what is selected. Everything
 * else is the trading convention: green buy, red sell, green money made. The
 * mark's own five colours are kept for the mark and its ring.
 *
 * Every colour that carries words clears 4.5:1 on the page, a panel, a raised
 * row and its own tint, and so do the ink's own colours on the ink. Text on a
 * filled buy, sell or signal surface is white by day and ink at night.
 */
const ink = {
  /** The stage behind every screen's head, and the dock. */
  ink: '#0C1122',
  /** The same, lit from its top. */
  inkLit: '#1B2444',
  /** A tile, a chip or a track on the ink. */
  inkRaised: '#1A2342',
  inkRule: 'rgba(157, 168, 198, 0.20)',
  inkText: '#F5F7FC',
  inkMuted: '#9DA8C6',
  inkUp: '#3FE0B5',
  inkDown: '#FF7E8B',
  inkWarn: '#FFC65C',
  inkAccent: '#6394FF',
};

const dark = {
  ...ink,
  background: '#0F1320',
  surface: '#141928',
  surfaceRaised: '#1C2336',
  /** Inputs and tiles sunk into a card. */
  surfaceSunken: '#1A2032',
  border: '#252D43',
  borderStrong: '#3A445F',
  text: '#E8EBF4',
  textMuted: '#929BB3',
  textFaint: '#8089A3',
  /** Up, buy — a price that rose, a buy button. */
  positive: '#2CC7A2',
  /** Money made: a position in profit, a take-profit line. */
  profit: '#2CC7A2',
  /** Down, loss, sell. */
  negative: '#FF6675',
  /** Caution: a demo account, a stale price. */
  warning: '#F7A600',
  /** An instrument somebody marked: a filled star, never words. */
  star: '#FFC65C',
  /** The signal: what can be pressed, what is selected, what has the focus. */
  accent: '#6394FF',
  /** The sides and the signal at a wash, for tiles and selected states. */
  buyTint: 'rgba(44, 199, 162, 0.14)',
  sellTint: 'rgba(255, 102, 117, 0.14)',
  accentTint: 'rgba(99, 148, 255, 0.14)',
  profitTint: 'rgba(44, 199, 162, 0.14)',
  warningTint: 'rgba(247, 166, 0, 0.14)',
  /** Text and glyphs on the signal colour. */
  onAccent: '#0A0E1A',
  /** Text and glyphs on a filled buy or sell surface. */
  onSide: '#0A0E1A',
  /** The dimmed page behind a sheet or a dialog. */
  scrim: 'rgba(4, 6, 12, 0.66)',
  /** The edge of something that has the focus: a field being typed in. */
  focus: '#6394FF',
  /** Candles, as the web draws them: brighter than the words' green and red. */
  candleUp: '#089981',
  candleDown: '#F23645',
  /** A card's lift: the colour its shadow is drawn in. */
  shadow: '#000000',
  /**
   * The name's five colours, one per letter (`components/logo.tsx`). GoTrade's
   * own set, not borrowed from another company's mark.
   */
  brandBlue: '#4F8CFF',
  brandCoral: '#FF6B6B',
  brandAmber: '#FFB84D',
  brandTeal: '#2DD4BF',
  brandViolet: '#A28BFF',
};

export type Palette = { readonly [K in keyof typeof dark]: string };

const light: Palette = {
  ...ink,
  background: '#F2F5FA',
  surface: '#FFFFFF',
  surfaceRaised: '#F0F3F9',
  surfaceSunken: '#F2F5FA',
  border: '#E3E8F1',
  borderStrong: '#C5CDDC',
  text: '#0F1529',
  textMuted: '#5C6478',
  textFaint: '#697186',
  positive: '#00755A',
  profit: '#00755A',
  negative: '#C41E3A',
  warning: '#964200',
  star: '#E39A00',
  accent: '#2152F0',
  buyTint: 'rgba(0, 117, 90, 0.10)',
  sellTint: 'rgba(196, 30, 58, 0.09)',
  accentTint: 'rgba(33, 82, 240, 0.09)',
  profitTint: 'rgba(0, 117, 90, 0.10)',
  warningTint: 'rgba(150, 66, 0, 0.10)',
  onAccent: '#FFFFFF',
  onSide: '#FFFFFF',
  scrim: 'rgba(12, 17, 34, 0.55)',
  focus: '#2152F0',
  candleUp: '#089981',
  candleDown: '#F23645',
  shadow: '#1A2340',
  brandBlue: '#1D4ED8',
  brandCoral: '#C2272E',
  brandAmber: '#9A4A06',
  brandTeal: '#0B6F66',
  brandViolet: '#6D28D9',
};

export type Scheme = 'dark' | 'light';
const palettes: Record<Scheme, Palette> = { dark, light };
let active: Scheme = 'light';
let version = 0;

/** Switches every colour the app reads. Screens re-render through `AppearanceProvider`. */
export function setScheme(next: Scheme): void {
  if (next === active) return;
  active = next;
  version += 1;
}

export function currentScheme(): Scheme {
  return active;
}

/**
 * `theme.colors.x` reads the active palette at the moment it is read, so a
 * colour used while rendering follows the scheme with no change to the
 * screens that use it.
 */
const colors = new Proxy({} as Palette, {
  get: (_target, key: string) => palettes[active][key as keyof Palette],
});

/**
 * A screen's styles, built from the active palette and rebuilt when it
 * changes. A drop-in for `StyleSheet.create`, which runs once when the module
 * loads and would keep the first palette's colours forever.
 */
const FIGURE_FACES = new Set<string>([
  'BarlowSemiCondensed_500Medium',
  'BarlowSemiCondensed_600SemiBold',
  'BarlowSemiCondensed_700Bold',
]);

/**
 * Every style set in a figure face gets tabular digits. Barlow's figures are
 * proportional by default; a price set in them would jiggle as it ticks. Done
 * here, once, so no screen can forget it.
 */
function withTabularFigures<T>(styles: T): T {
  for (const style of Object.values(styles as Record<string, unknown>)) {
    if (style === null || typeof style !== 'object') continue;
    const record = style as { fontFamily?: unknown; fontVariant?: unknown };
    if (typeof record.fontFamily === 'string' && FIGURE_FACES.has(record.fontFamily)) {
      record.fontVariant ??= ['tabular-nums'];
    }
  }
  return styles;
}

export function themedStyles<T extends StyleSheet.NamedStyles<T>>(factory: () => T): T {
  let built: T | null = null;
  let builtFor = -1;
  return new Proxy({} as T, {
    get: (_target, key) => {
      if (built === null || builtFor !== version) {
        // `StyleSheet.create` returns its argument unchanged in this React
        // Native; calling the factory is the whole of it, and keeps this
        // module loadable where React Native is not (unit tests).
        built = withTabularFigures(factory());
        builtFor = version;
      }
      return built[key as keyof T];
    },
  });
}

export const theme = {
  colors,
  /**
   * Space in eighths of 8, snapped to a 4-point grid: every gap, pad and margin
   * in the app lands on 4, 8, 12, 16, 24… whatever fraction a screen asked for.
   */
  spacing: (units: number) => Math.max(0, Math.round((units * 8) / 4) * 4),
  /** Corners, by what they hold: a tag, a segment, a control, a box, a sheet. */
  radius: { xs: 6, sm: 10, md: 14, lg: 20, xl: 28, pill: 999 },
  /** The type scale. Eight sizes; no screen picks its own. */
  type: {
    // 12, not 11, since 1.11: the web raised its floor to 12 for secondary
    // lines on the same day, and an 11 on a phone at arm's length is fine print.
    caption: 12,
    label: 12,
    small: 13,
    body: 15,
    title: 17,
    heading: 20,
    display: 28,
    /** The one live figure on a screen's stage. */
    hero: 40,
  },
  /**
   * Control heights, and every control is one of them: a chip or a round
   * tool, a segment or a small field, a tile or a sheet's button, the button a
   * screen exists for.
   */
  control: { xs: 32, sm: 36, md: 44, lg: 52 },
  /**
   * Families by weight. Android picks a face by family, not by `fontWeight`,
   * so each weight is its own family and styles name one rather than a
   * weight (see `lib/fonts.ts`).
   *
   * Inter for words, as the web sets them since 18 December.
   */
  font: {
    regular: 'Inter_400Regular',
    medium: 'Inter_500Medium',
    semibold: 'Inter_600SemiBold',
    bold: 'Inter_700Bold',
    heavy: 'Inter_800ExtraBold',
    /**
     * Figures: Barlow Semi Condensed, set with tabular digits (see
     * `themedStyles`), so a ticking price never shuffles sideways and more of
     * a long number fits a narrow column — the web's `.numeric` face.
     */
    mono: 'BarlowSemiCondensed_500Medium',
    monoBold: 'BarlowSemiCondensed_600SemiBold',
    monoHeavy: 'BarlowSemiCondensed_700Bold',
  },
};

/**
 * A palette colour at an opacity, for washes, glows and shadows: `#22AB94`
 * at 0.4 is `rgba(34, 171, 148, 0.4)`. A colour already written as `rgba(…)`
 * keeps its channels and takes the new alpha.
 */
export function withAlpha(colour: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const hex = /^#([0-9a-f]{6})$/i.exec(colour.trim());
  if (hex !== null) {
    const n = parseInt(hex[1] ?? '0', 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(colour.trim());
  if (rgba !== null) return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${a})`;
  return colour;
}

/** Colour for a signed money figure: green above zero, red below, muted at zero. */
export function signColor(value: string | number): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return theme.colors.textMuted;
  return numeric > 0 ? theme.colors.profit : theme.colors.negative;
}

/** Colour for a price change: green up, red down — a market moving, not money made. */
export function changeColor(value: string | number): string {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric === 0) return theme.colors.textMuted;
  return numeric > 0 ? theme.colors.positive : theme.colors.negative;
}

/**
 * Which way a money figure moved, compared as exact decimal strings — never
 * through a double, which can lose the last cent of a large figure. `null`
 * for a first value, an unchanged one, or something that is not a number.
 */
export function moved(before: string | null, after: string | null): 'up' | 'down' | null {
  if (before === null || after === null || before === after) return null;
  const order = compareDecimal(before.trim(), after.trim());
  return order === null || order === 0 ? null : order < 0 ? 'up' : 'down';
}

function compareDecimal(a: string, b: string): number | null {
  const parse = (text: string) => {
    const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
    if (match === null) return null;
    const whole = (match[2] ?? '0').replace(/^0+(?=\d)/, '');
    const fraction = (match[3] ?? '').replace(/0+$/, '');
    const zero = /^0*$/.test(whole) && fraction === '';
    return { negative: match[1] === '-' && !zero, whole, fraction };
  };
  const x = parse(a);
  const y = parse(b);
  if (x === null || y === null) return null;
  if (x.negative !== y.negative) return x.negative ? -1 : 1;
  const magnitude = (() => {
    if (x.whole.length !== y.whole.length) return x.whole.length < y.whole.length ? -1 : 1;
    if (x.whole !== y.whole) return x.whole < y.whole ? -1 : 1;
    const width = Math.max(x.fraction.length, y.fraction.length);
    const fx = x.fraction.padEnd(width, '0');
    const fy = y.fraction.padEnd(width, '0');
    return fx === fy ? 0 : fx < fy ? -1 : 1;
  })();
  return x.negative ? -magnitude : magnitude;
}

/**
 * Formats a signed money amount for display.
 *
 * A leading `+` on a profit, because on a small screen the sign is most of the
 * message. Never rounds: the string arrives from the server as an exact decimal
 * and reformatting it in JavaScript is where money loses precision.
 */
export function formatSigned(value: string): string {
  if (value.startsWith('-')) return value;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric === 0) return value;
  return `+${value}`;
}
