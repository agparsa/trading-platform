import React from 'react';
import { Text, View } from 'react-native';
import { Ring } from './ring';
import { theme, themedStyles } from '../lib/theme';

/** The first letters of the first two names, for where a photo would be. */
export function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter((part) => part !== '')
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '•'
  );
}

/**
 * Whose account this is, on the stage: their initials inside the mark's ring,
 * their name, and a line under it. The ring is whole in the mark's colours, or
 * filled as far as `share` says — how many of the account's protections are on.
 */
export function Person({
  name,
  line,
  note,
  share = 1,
}: {
  name: string | undefined;
  line: string | undefined;
  note?: string;
  share?: number;
}): React.ReactElement {
  return (
    <View style={styles.person}>
      <Ring size={68} stroke={5} share={share}>
        <Text style={styles.initials} accessibilityElementsHidden>
          {name === undefined ? '…' : initialsOf(name)}
        </Text>
      </Ring>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.name} numberOfLines={1}>
          {name ?? '…'}
        </Text>
        <Text style={styles.line} numberOfLines={1}>
          {line ?? ''}
        </Text>
        {note === undefined ? null : <Text style={styles.line}>{note}</Text>}
      </View>
    </View>
  );
}

const styles = themedStyles(() => ({
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing(2),
    marginTop: theme.spacing(1.5),
  },
  initials: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading,
  },
  name: {
    fontFamily: theme.font.heavy,
    color: theme.colors.inkText,
    fontSize: theme.type.heading + 2,
    letterSpacing: -0.5,
  },
  line: {
    fontFamily: theme.font.regular,
    color: theme.colors.inkMuted,
    fontSize: theme.type.small,
    marginTop: 3,
  },
}));
