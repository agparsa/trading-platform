import type { StyleSheet } from 'react-native';

/**
 * Two palettes, one design: an instrument panel.
 *
 * Cool slate rather than black, so long sessions in a dim room are easy on the
 * eye and surfaces separate by value, not by glow. One signal colour, the
 * amber of the GoTrade mark, marks what can be pressed and what is selected:
 * the active tab, the focused field, the primary button. Everything else is
 * the trading convention — green buy, red sell, blue money made — and stays
 * out of the chrome, so a colour on screen always means something.
 *
 * Light keeps every meaning at a contrast that holds on white; its signal is
 * a deeper amber so it still reads as text.
 */
const dark = {
  background: '#0F151D',
  surface: '#161E28',
  surfaceRaised: '#1E2834',
  /** Inputs and tiles sunk into a card. */
  surfaceSunken: '#0B1118',
  border: '#243041',
  borderStrong: '#34445A',
  text: '#E8EEF5',
  textMuted: '#8C9BB0',
  textFaint: '#5B6A7F',
  /** Up, buy — a price that rose, a buy button. */
  positive: '#16C784',
  /**
   * Money made: a position in profit, a take-profit line. Blue, so a figure
   * that is up reads as "up" rather than as "a buy".
   */
  profit: '#38BDF8',
  /** Down, loss, sell. */
  negative: '#FF6369',
  /** Caution: a demo account, a stale price. Orange, apart from the signal. */
  warning: '#FB923C',
  /** The signal: what can be pressed, what is selected, what has the focus. */
  accent: '#FFB84D',
  /** The sides and the signal at a wash, for tiles and selected states. */
  buyTint: 'rgba(22, 199, 132, 0.14)',
  sellTint: 'rgba(255, 99, 105, 0.14)',
  accentTint: 'rgba(255, 184, 77, 0.14)',
  profitTint: 'rgba(56, 189, 248, 0.14)',
  warningTint: 'rgba(251, 146, 60, 0.14)',
  /** Text and glyphs on the signal colour. */
  onAccent: '#1C1406',
  /** Text and glyphs on a filled buy or sell surface. */
  onSide: '#FFFFFF',
  /** The dimmed page behind a sheet or a dialog. */
  scrim: 'rgba(5, 9, 14, 0.66)',
  /** The edge of something that has the focus: a field being typed in. */
  focus: '#FFB84D',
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
  background: '#EDF1F5',
  surface: '#FFFFFF',
  surfaceRaised: '#F2F5F8',
  surfaceSunken: '#F6F8FA',
  border: '#D8DFE7',
  borderStrong: '#BCC7D4',
  text: '#0E1622',
  textMuted: '#4A586B',
  textFaint: '#8492A6',
  positive: '#0B9B68',
  profit: '#0284C7',
  negative: '#D92D3A',
  warning: '#9A3A06',
  accent: '#B45309',
  buyTint: 'rgba(11, 155, 104, 0.10)',
  sellTint: 'rgba(217, 45, 58, 0.09)',
  accentTint: 'rgba(180, 83, 9, 0.10)',
  profitTint: 'rgba(2, 132, 199, 0.10)',
  warningTint: 'rgba(194, 65, 12, 0.10)',
  onAccent: '#FFFFFF',
  onSide: '#FFFFFF',
  scrim: 'rgba(15, 23, 42, 0.38)',
  focus: '#B45309',
  brandBlue: '#1D4ED8',
  brandCoral: '#C2272E',
  brandAmber: '#9A4A06',
  brandTeal: '#0B6F66',
  brandViolet: '#6D28D9',
};

export type Scheme = 'dark' | 'light';
const palettes: Record<Scheme, Palette> = { dark, light };
let active: Scheme = 'dark';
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
  /** Tight corners: an instrument panel, not a toy. */
  radius: { xs: 4, sm: 6, md: 8, lg: 10, pill: 999 },
  /** The type scale. Seven sizes; no screen picks its own. */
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
  },
  /** Control heights: chips and segments, tiles and inputs, buttons. */
  control: { sm: 36, md: 44, lg: 52 },
  /**
   * Families by weight. Android picks a face by family, not by `fontWeight`,
   * so each weight is its own family and styles name one rather than a
   * weight (see `lib/fonts.ts`).
   */
  font: {
    regular: 'Barlow_400Regular',
    medium: 'Barlow_500Medium',
    semibold: 'Barlow_600SemiBold',
    bold: 'Barlow_700Bold',
    heavy: 'Barlow_800ExtraBold',
    /**
     * Figures: Barlow Semi Condensed, set with tabular digits (see
     * `themedStyles`), so a ticking price never shuffles sideways and more of
     * a long number fits a narrow column.
     */
    mono: 'BarlowSemiCondensed_500Medium',
    monoBold: 'BarlowSemiCondensed_600SemiBold',
    monoHeavy: 'BarlowSemiCondensed_700Bold',
  },
};

/** Colour for a signed money figure: blue above zero, red below, muted at zero. */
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
