import type { StyleSheet } from 'react-native';

/**
 * Two palettes: dark, the default, and light.
 *
 * A trading terminal is looked at for hours, often in a dim room, and every
 * professional one is dark for that reason — so dark stays the default. Light
 * is there for daylight and for people who read better dark-on-light. The
 * dark colours are the web terminal's, so a trader moving between the two is
 * not relearning what green means; the light ones keep the same meanings at a
 * contrast that holds on white.
 */
const dark = {
  background: '#07090D',
  surface: '#10141B',
  surfaceRaised: '#181D26',
  /** Inputs and tiles sunk into a card. */
  surfaceSunken: '#0C1016',
  border: '#212835',
  borderStrong: '#2F3847',
  text: '#EEF1F6',
  textMuted: '#8590A3',
  textFaint: '#566074',
  /** Up, buy — a price that rose, a buy button. */
  positive: '#16C784',
  /**
   * Money made: a position in profit, a take-profit line. Blue, so a figure
   * that is up reads as "up" rather than as "a buy" — the web terminal's
   * `--color-terminal-profit`.
   */
  profit: '#38BDF8',
  /** Down, loss, sell. */
  negative: '#EA3943',
  warning: '#F0A70A',
  accent: '#3B82F6',
  /** The sides and the accent at a wash, for tiles and selected states. */
  buyTint: 'rgba(22, 199, 132, 0.14)',
  sellTint: 'rgba(234, 57, 67, 0.14)',
  accentTint: 'rgba(59, 130, 246, 0.16)',
  profitTint: 'rgba(56, 189, 248, 0.14)',
  warningTint: 'rgba(240, 167, 10, 0.14)',
  /** Text and glyphs on a filled accent, buy or sell surface. */
  onAccent: '#FFFFFF',
  /** The dimmed page behind a sheet or a dialog. */
  scrim: 'rgba(3, 6, 12, 0.62)',
  /** The borders of something that has the focus: a field being typed in. */
  focus: '#3B82F6',
  /**
   * The name's five colours, one per letter (`components/logo.tsx`). GoTrade's
   * own set, not borrowed from another company's mark; each is bright enough
   * to read on its background.
   */
  brandBlue: '#4F8CFF',
  brandCoral: '#FF6B6B',
  brandAmber: '#FFB84D',
  brandTeal: '#2DD4BF',
  brandViolet: '#A28BFF',
};

export type Palette = { readonly [K in keyof typeof dark]: string };

const light: Palette = {
  background: '#F4F6F9',
  surface: '#FFFFFF',
  surfaceRaised: '#EEF1F5',
  surfaceSunken: '#F7F8FA',
  border: '#E1E5EB',
  borderStrong: '#C9D0DA',
  text: '#0B1220',
  textMuted: '#4F5B6E',
  textFaint: '#8B95A7',
  positive: '#0B9B68',
  profit: '#0284C7',
  negative: '#D92D3A',
  warning: '#B7791F',
  accent: '#2563EB',
  buyTint: 'rgba(11, 155, 104, 0.10)',
  sellTint: 'rgba(217, 45, 58, 0.09)',
  accentTint: 'rgba(37, 99, 235, 0.10)',
  profitTint: 'rgba(2, 132, 199, 0.10)',
  warningTint: 'rgba(183, 121, 31, 0.12)',
  onAccent: '#FFFFFF',
  scrim: 'rgba(15, 23, 42, 0.38)',
  focus: '#2563EB',
  brandBlue: '#2563EB',
  brandCoral: '#E5484D',
  brandAmber: '#D97706',
  brandTeal: '#0D9488',
  brandViolet: '#7C3AED',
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
export function themedStyles<T extends StyleSheet.NamedStyles<T>>(factory: () => T): T {
  let built: T | null = null;
  let builtFor = -1;
  return new Proxy({} as T, {
    get: (_target, key) => {
      if (built === null || builtFor !== version) {
        // `StyleSheet.create` returns its argument unchanged in this React
        // Native; calling the factory is the whole of it, and keeps this
        // module loadable where React Native is not (unit tests).
        built = factory();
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
  radius: { xs: 6, sm: 8, md: 12, lg: 16, pill: 999 },
  /** The type scale. Seven sizes; no screen picks its own. */
  type: {
    caption: 11,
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
    regular: 'Vazirmatn_400Regular',
    medium: 'Vazirmatn_500Medium',
    semibold: 'Vazirmatn_600SemiBold',
    bold: 'Vazirmatn_700Bold',
    heavy: 'Vazirmatn_800ExtraBold',
    /** Prices and P&L. Tabular figures stop the numbers dancing as they tick. */
    mono: 'JetBrainsMono_500Medium',
    monoBold: 'JetBrainsMono_700Bold',
    monoHeavy: 'JetBrainsMono_800ExtraBold',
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
