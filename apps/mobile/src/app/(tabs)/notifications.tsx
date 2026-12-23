import { shortMoment } from '../../lib/format';
import { useDockSpace } from '../../components/dock';
import { Icon, type IconName } from '../../components/icons';
import { listRow } from '../../lib/surfaces';
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useSession } from '../../lib/session';
import { Button, Empty, ErrorNote, Screen, SkeletonRows } from '../../components/ui';
import { theme, themedStyles, withAlpha } from '../../lib/theme';
import { useT } from '../../lib/i18n';

interface Notice {
  id: string;
  kind: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

const severityColor = (severity: Notice['severity']): string =>
  severity === 'CRITICAL'
    ? theme.colors.negative
    : severity === 'WARNING'
      ? theme.colors.warning
      : theme.colors.accent;

const severityIcon = (severity: Notice['severity']): IconName =>
  severity === 'INFO' ? 'bell' : 'shield';

export default function NotificationCentre(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
  const dockSpace = useDockSpace();
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setNotices(await api.get<Notice[]>('/notifications', { query: { limit: 100 } }));
      setError(null);
    } catch {
      setError(t('notices.loadFailed'));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (id: string) => {
    // Optimistic: the row greys out immediately, because waiting for a round
    // trip to acknowledge a tap makes the list feel broken.
    setNotices(
      (current) =>
        current?.map((notice) =>
          notice.id === id ? { ...notice, readAt: new Date().toISOString() } : notice,
        ) ?? null,
    );
    try {
      await api.post(`/notifications/${id}/read`, {}, { idempotencyKey: `read:${id}` });
    } catch {
      void load();
    }
  };

  /** Everything at once, as the list says: greyed now, and read again if it was not kept. */
  const markAllRead = async () => {
    const now = new Date().toISOString();
    setNotices(
      (current) => current?.map((notice) => ({ ...notice, readAt: notice.readAt ?? now })) ?? null,
    );
    try {
      await api.post('/notifications/read-all', {}, { idempotencyKey: `read-all:${now}` });
    } catch {
      void load();
    }
  };
  const unread = (notices ?? []).some((notice) => notice.readAt === null);

  return (
    <Screen flush>
      {error === null ? null : (
        <View style={{ paddingHorizontal: theme.spacing(2) }}>
          <ErrorNote message={error} />
        </View>
      )}
      <FlatList
        contentContainerStyle={{ paddingBottom: dockSpace }}
        data={notices ?? []}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
        ListHeaderComponent={
          unread ? (
            <View style={styles.all}>
              <Button
                label={t('notices.readAll')}
                variant="quiet"
                size="sm"
                onPress={() => void markAllRead()}
                style={{ marginTop: 0 }}
              />
            </View>
          ) : null
        }
        ListEmptyComponent={
          notices === null ? (
            <SkeletonRows label={t('common.loading')} />
          ) : (
            <Empty art="inbox" message={t('notices.none')} hint={t('notices.noneHint')} />
          )
        }
        renderItem={({ item }) => {
          const colour = severityColor(item.severity);
          const unread = item.readAt === null;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.title}. ${item.body}`}
              onPress={() => {
                if (unread) void markRead(item.id);
              }}
              style={({ pressed }) => [
                styles.row,
                pressed ? { backgroundColor: theme.colors.surfaceRaised } : null,
              ]}
            >
              <View style={[styles.disc, { backgroundColor: withAlpha(colour, 0.12) }]}>
                <Icon name={severityIcon(item.severity)} color={colour} size={19} />
              </View>
              <View style={styles.content}>
                <View style={styles.head}>
                  <Text style={[styles.title, unread ? null : styles.read]}>{item.title}</Text>
                  {unread ? <View style={styles.dot} /> : null}
                </View>
                <Text style={styles.body}>{item.body}</Text>
                <Text style={styles.when}>{shortMoment(item.createdAt)}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = themedStyles(() => ({
  all: { alignItems: 'flex-end', paddingHorizontal: theme.spacing(1) },
  row: {
    ...listRow(),
    flexDirection: 'row',
    gap: theme.spacing(1.5),
    paddingVertical: theme.spacing(1.75),
  },
  disc: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing(1) },
  title: {
    flex: 1,
    fontFamily: theme.font.bold,
    color: theme.colors.text,
    fontSize: theme.type.body,
  },
  read: { fontFamily: theme.font.medium },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.accent },
  body: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small + 1,
    lineHeight: 20,
    marginTop: 2,
  },
  when: {
    fontFamily: theme.font.regular,
    color: theme.colors.textFaint,
    fontSize: theme.type.label,
    marginTop: theme.spacing(0.5),
  },
}));
