import { currentScheme, theme, withAlpha } from './theme';

/**
 * The app's few kinds of surface, as style fragments every screen spreads
 * into its own styles. One definition per kind, so a box on the account screen
 * and a box on the ticket are the same box: the same corner, the same edge,
 * the same fill, in both themes.
 *
 * Functions, not objects: they read the active palette when a screen's
 * `themedStyles` rebuilds, so switching dark and light recolours them too.
 */

/**
 * A box lifted off the page. By day a soft two-layer shadow, as the web's
 * floating panels have; at night none — a shadow on near-black is mud, and
 * the hairline edge does the separating.
 */
export const lift = () =>
  currentScheme() === 'light'
    ? ({
        boxShadow: `0px 1px 2px ${withAlpha(theme.colors.shadow, 0.05)}, 0px 8px 22px -12px ${withAlpha(theme.colors.shadow, 0.22)}`,
      } as const)
    : ({} as const);

/**
 * A filled control's glow in its own colour — Buy green, Sell red, the signal
 * blue — the web's `.tp-glow-*`, under the control rather than around it.
 */
export const glow = (colour: string, strength = 0.7) =>
  ({ boxShadow: `0px 10px 22px -10px ${withAlpha(colour, strength)}` }) as const;

/** A box on the page: a card, a section, a list row that stands alone. */
export const box = () =>
  ({
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    ...lift(),
  }) as const;

/** Something set into a box: a field, a fact tile, a stepper, a segment track. */
export const sunken = () =>
  ({
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
  }) as const;

/**
 * A box raised above its neighbours: the selected segment, a secondary button.
 * By day it is white over the grey of its track, with a shadow; at night a
 * lighter panel with a stronger edge.
 */
export const raised = () =>
  currentScheme() === 'light'
    ? ({
        backgroundColor: theme.colors.surface,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.colors.border,
        boxShadow: `0px 1px 3px ${withAlpha(theme.colors.shadow, 0.12)}`,
      } as const)
    : ({
        backgroundColor: theme.colors.surfaceRaised,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.colors.borderStrong,
      } as const);

/**
 * A row of a list drawn as one box: positions, orders, a day's trades,
 * notices. The first row carries the top edge and corners, the last the
 * bottom corners; rows between share their rules.
 */
export const listRow = () =>
  ({
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 1,
  }) as const;

export const listRowFirst = () =>
  ({
    borderTopWidth: 1,
    borderTopLeftRadius: theme.radius.lg,
    borderTopRightRadius: theme.radius.lg,
  }) as const;

export const listRowLast = () =>
  ({
    borderBottomLeftRadius: theme.radius.lg,
    borderBottomRightRadius: theme.radius.lg,
    marginBottom: theme.spacing(1),
  }) as const;

/** A box's heading: Margin, Account details. Sentence case, quiet, not shouted. */
export const boxTitle = () =>
  ({
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    letterSpacing: 0.1,
  }) as const;

/** A text field: the same height, edge and type wherever something is typed. */
export const field = () =>
  ({
    ...sunken(),
    minHeight: theme.control.lg,
    paddingHorizontal: theme.spacing(1.75),
    fontFamily: theme.font.mono,
    fontSize: theme.type.body,
    color: theme.colors.text,
  }) as const;

/** A field's label above it. */
export const fieldLabel = () =>
  ({
    fontFamily: theme.font.semibold,
    color: theme.colors.textMuted,
    fontSize: theme.type.label,
    marginBottom: theme.spacing(0.75),
  }) as const;
