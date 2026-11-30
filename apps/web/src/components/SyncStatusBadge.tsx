import { Badge, Button, Group, Popover, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconAlertTriangle, IconRefresh } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { type DesktopSyncStatus, desktopBridge } from '../desktop/bridge';

/** Always-visible synchronisation indicator (story T-06). Shown only in the desktop app. */
export function SyncStatusBadge() {
  const { t, i18n } = useTranslation();
  const bridge = desktopBridge();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['sync-status'],
    queryFn: () => bridge!.sync.status(),
    enabled: bridge !== null,
    refetchInterval: 5_000,
  });
  const syncNow = useMutation({
    mutationFn: () => bridge!.sync.syncNow(),
    onSuccess: (status) => {
      queryClient.setQueryData(['sync-status'], status);
      // Screens show the data just received from the server.
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'sync-status' });
    },
  });
  const acknowledge = useMutation({
    mutationFn: (opId: string) => bridge!.sync.acknowledge(opId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['sync-status'] }),
  });
  if (!bridge || !data) return null;

  const time = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(i18n.language) : t('sync.never');

  return (
    <Popover width={360} position="bottom-start" shadow="md" withArrow>
      <Popover.Target>
        <UnstyledButton>
          <Group gap={6} wrap="nowrap">
            <StateBadge status={data} />
            {data.attention.length > 0 && (
              <Badge color="red" variant="filled" leftSection={<IconAlertTriangle size={14} />}>
                {t('sync.attention', { count: data.attention.length })}
              </Badge>
            )}
          </Group>
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="sm">
          <Text size="sm">{t('sync.lastSync', { time: time(data.lastSyncAt) })}</Text>
          <Button
            leftSection={<IconRefresh size={16} />}
            onClick={() => syncNow.mutate()}
            loading={syncNow.isPending}
            size="xs"
          >
            {t('sync.syncNow')}
          </Button>
          {data.attention.length > 0 && (
            <Stack gap="xs">
              <Text fw={600} size="sm">
                {t('sync.attentionTitle')}
              </Text>
              {data.attention.map((item) => (
                <Stack key={item.opId} gap={2} p="xs" bg="var(--mantine-color-gray-0)">
                  <Text size="sm" fw={500}>
                    {item.label}
                  </Text>
                  <Text size="xs">
                    {[
                      ...item.fields.flatMap((f) => {
                        const key = fieldKey(f);
                        return key ? [t(key)] : [];
                      }),
                      time(item.createdAt),
                    ].join(' · ')}
                  </Text>
                  <Text size="xs" c={item.result === 'rejected' ? 'red' : 'orange'}>
                    {item.result === 'rejected'
                      ? `${t('sync.rejectedItem')}${item.error ? ` : ${t(item.error)}` : ''}`
                      : t('sync.conflictItem')}
                  </Text>
                  <Button
                    variant="subtle"
                    size="compact-xs"
                    w="fit-content"
                    onClick={() => acknowledge.mutate(item.opId)}
                  >
                    {t('sync.acknowledge')}
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

const ASSIGNMENT = ['siteId', 'departmentId', 'positionId', 'population', 'managerId', 'status'];
const IDENTITY = ['lastName', 'firstNames', 'gender', 'birthDate', 'nationality', 'phone', 'email'];

function fieldKey(field: string): string | null {
  if (ASSIGNMENT.includes(field)) return `employees.fields.${field}`;
  if (IDENTITY.includes(field)) return `employees.${field}`;
  return null;
}

function StateBadge({ status }: { status: DesktopSyncStatus }) {
  const { t } = useTranslation();
  if (status.state === 'offline') {
    const time = status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleTimeString() : '—';
    return (
      <Badge color="red" variant="filled">
        {t('sync.offline', { time })}
      </Badge>
    );
  }
  if (status.state === 'pending') {
    return (
      <Badge color="orange" variant="filled">
        {t('sync.pending', { count: status.pending })}
      </Badge>
    );
  }
  return (
    <Badge color="teal" variant="light">
      {t('sync.synced')}
    </Badge>
  );
}
