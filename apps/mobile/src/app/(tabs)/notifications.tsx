import { shortMoment } from '../../lib/format';
import { listRow, listRowFirst, listRowLast } from '../../lib/surfaces';
import React, { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { useSession } from '../../lib/session';
import { Empty, ErrorNote, Screen } from '../../components/ui';
import { theme, themedStyles } from '../../lib/theme';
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

export default function NotificationCentre(): React.ReactElement {
  const t = useT();
  const { api } = useSession();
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

  return (
    <Screen>
      {error === null ? null : <ErrorNote message={error} />}
      <FlatList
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
        ListEmptyComponent={
          notices === null ? (
            <Empty message={t('common.loading')} />
          ) : (
            <Empty icon="bell" message={t('notices.none')} hint={t('notices.noneHint')} />
          )
        }
        renderItem={({ item, index }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.title}. ${item.body}`}
            onPress={() => {
              if (item.readAt === null) void markRead(item.id);
            }}
            style={[
              styles.row,
              index === 0 ? styles.rowFirst : null,
              index === (notices ?? []).length - 1 ? styles.rowLast : null,
              item.readAt === null ? styles.unread : null,
            ]}
          >
            <View style={[styles.stripe, { backgroundColor: severityColor(item.severity) }]} />
            <View style={styles.content}>
              <Text style={styles.title}>{item.title}</Text>
              <Text style={styles.body}>{item.body}</Text>
              <Text style={styles.when}>{shortMoment(item.createdAt)}</Text>
            </View>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = themedStyles(() => ({
  rowFirst: listRowFirst(),
  rowLast: listRowLast(),
  row: {
    ...listRow(),
    flexDirection: 'row',
    overflow: 'hidden',
    minHeight: theme.control.md,
  },
  unread: { backgroundColor: theme.colors.surfaceRaised },
  stripe: { width: 3 },
  content: { flex: 1, padding: theme.spacing(1.5) },
  title: { fontFamily: theme.font.semibold, color: theme.colors.text, fontSize: theme.type.body },
  body: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.small,
    marginTop: theme.spacing(0.25),
  },
  when: {
    fontFamily: theme.font.regular,
    color: theme.colors.textMuted,
    fontSize: theme.type.caption,
    marginTop: theme.spacing(0.5),
  },
}));
