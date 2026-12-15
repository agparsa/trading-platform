import { theme } from './theme';

/**
 * The app's few kinds of surface, as style fragments every screen spreads
 * into its own styles. One definition per kind, so a box on the account screen
 * and a box on the ticket are the same box: the same corner, the same edge,
 * the same fill, in both themes.
 *
 * Functions, not objects: they read the active palette when a screen's
 * `themedStyles` rebuilds, so switching dark and light recolours them too.
 */

/** A box on the page: a card, a section, a list row that stands alone. */
export const box = () =>
  ({
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
  }) as const;

/** Something set into a box: a field, a fact tile, a stepper, a segment track. */
export const sunken = () =>
  ({
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
  }) as const;

/** A box raised above its neighbours: the selected segment, a secondary button. */
export const raised = () =>
  ({
    backgroundColor: theme.colors.surfaceRaised,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.borderStrong,
  }) as const;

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
