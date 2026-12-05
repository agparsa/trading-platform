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

/** A box's small heading: ACCOUNT DETAILS, BEFORE YOU PLACE IT. */
export const boxTitle = () =>
  ({
    fontFamily: theme.font.bold,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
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
