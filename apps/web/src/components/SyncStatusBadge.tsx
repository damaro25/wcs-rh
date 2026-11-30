import { Badge } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { desktopBridge } from '../desktop/bridge';

/** Always-visible synchronisation indicator (story T-06). Shown only in the desktop app. */
export function SyncStatusBadge() {
  const { t } = useTranslation();
  const bridge = desktopBridge();
  const { data } = useQuery({
    queryKey: ['sync-status'],
    queryFn: () => bridge!.sync.status(),
    enabled: bridge !== null,
    refetchInterval: 5_000,
  });
  if (!bridge || !data) return null;
  if (data.state === 'offline') {
    const time = data.lastSyncAt ? new Date(data.lastSyncAt).toLocaleTimeString() : '—';
    return (
      <Badge color="red" variant="filled">
        {t('sync.offline', { time })}
      </Badge>
    );
  }
  if (data.state === 'pending') {
    return (
      <Badge color="orange" variant="filled">
        {t('sync.pending', { count: data.pending })}
      </Badge>
    );
  }
  return (
    <Badge color="teal" variant="light">
      {t('sync.synced')}
    </Badge>
  );
}
