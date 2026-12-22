import { currentScheme, theme, withAlpha } from './theme';

/**
 * The app's few kinds of surface, as style fragments every screen spreads
 * into its own styles. One definition per kind, so a box on the account screen
 * and a box on the ticket are the same box: the same corner, the same fill, in
 * both themes.
 *
 * Boxes have no edge. White on the grey page is edge enough by day, and a
 * lighter ink at night; lists have no box at all — they are the sheet itself,
 * ruled. Edges are kept for what is typed into or pressed.
 *
 * Functions, not objects: they read the active palette when a screen's
 * `themedStyles` rebuilds, so switching dark and light recolours them too.
 */

/** Something floating over the page: a notice, a moment. Never a box on it. */
export const lift = () =>
  currentScheme() === 'light'
    ? ({
        boxShadow: `0px 2px 6px ${withAlpha(theme.colors.shadow, 0.06)}, 0px 18px 40px -16px ${withAlpha(theme.colors.shadow, 0.32)}`,
      } as const)
    : ({ boxShadow: '0px 18px 40px -12px rgba(0,0,0,0.7)' } as const);

/** A box on the page: a card, a section, a group of settings. */
export const box = () =>
  ({
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
  }) as const;

/** Something set into a box: a field, a fact tile, a stepper, a segment track. */
export const sunken = () =>
  ({
    backgroundColor: theme.colors.surfaceSunken,
    borderRadius: theme.radius.md,
  }) as const;

/**
 * A box raised above its neighbours: the selected segment, a secondary button.
 * By day it is white over the grey of its track, with a shadow; at night a
 * lighter panel.
 */
export const raised = () =>
  currentScheme() === 'light'
    ? ({
        backgroundColor: theme.colors.surface,
        borderRadius: theme.radius.md,
        boxShadow: `0px 1px 2px ${withAlpha(theme.colors.shadow, 0.08)}, 0px 3px 8px ${withAlpha(theme.colors.shadow, 0.08)}`,
      } as const)
    : ({
        backgroundColor: theme.colors.borderStrong,
        borderRadius: theme.radius.md,
      } as const);

/** A row of a list, edge to edge on the sheet, ruled from the next. */
export const listRow = () =>
  ({
    paddingHorizontal: theme.spacing(2),
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  }) as const;

/** A box's heading: Margin, Account details. Sentence case, quiet, not shouted. */
export const boxTitle = () =>
  ({
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
    letterSpacing: -0.1,
  }) as const;

/** A text field: the same height, edge and type wherever something is typed. */
export const field = () =>
  ({
    ...sunken(),
    borderWidth: 1.5,
    borderColor: 'transparent',
    minHeight: theme.control.lg,
    paddingHorizontal: theme.spacing(1.75),
    fontFamily: theme.font.monoBold,
    fontSize: theme.type.title,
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
