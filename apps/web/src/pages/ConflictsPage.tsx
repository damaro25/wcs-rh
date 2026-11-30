import { Alert, Badge, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconCloudUpload } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SyncConflictView } from '@wcs-rh/shared';
import { useTranslation } from 'react-i18next';
import { errorKey } from '../api/errors';
import { useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';

export function ConflictsPage() {
  const { t, i18n } = useTranslation();
  const { gateway, can } = useAuth();
  const queryClient = useQueryClient();
  const sites = useSites();
  const canResolve = can('sync.conflict:resolve');

  const { data, error, isLoading } = useQuery({
    queryKey: ['sync-conflicts'],
    queryFn: () => gateway.get<SyncConflictView[]>('/sync/conflicts'),
  });

  const resolve = useMutation({
    mutationFn: (input: { id: string; choice: 'server' | 'local' }) =>
      gateway.post<SyncConflictView>(`/sync/conflicts/${input.id}/resolve`, {
        choice: input.choice,
      }),
    onSuccess: () => {
      notifications.show({ color: 'teal', message: t('sync.resolved') });
      void queryClient.invalidateQueries({ queryKey: ['sync-conflicts'] });
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      void queryClient.invalidateQueries({ queryKey: ['employee'] });
    },
    onError: (e) => notifications.show({ color: 'red', message: t(errorKey(e)) }),
  });

  const display = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return '—';
    if (field === 'siteId') {
      const site = sites.data?.find((s) => s.id === value);
      return site ? `${site.code} · ${site.name}` : String(value);
    }
    if (field === 'population') return t(`employees.populations.${String(value)}`);
    return String(value);
  };

  return (
    <Stack>
      <Title order={2}>{t('sync.conflictsTitle')}</Title>
      <Text c="dimmed">{t('sync.conflictsHelp')}</Text>
      <ErrorAlert error={error} />
      {!isLoading && data?.length === 0 && (
        <Alert color="teal" icon={<IconCheck size={18} />}>
          {t('sync.noConflicts')}
        </Alert>
      )}
      {data?.map((conflict) => {
        const busy = resolve.isPending && resolve.variables?.id === conflict.id;
        return (
          <Card key={conflict.id} withBorder padding="md" data-testid="conflict-card">
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={600}>{conflict.rowLabel}</Text>
                <Badge variant="light">{t(`employees.fields.${conflict.field}`)}</Badge>
              </Group>
              <Group grow align="flex-start">
                <Stack gap={2}>
                  <Text size="sm" c="dimmed">
                    {t('sync.serverValue')}
                  </Text>
                  <Text fw={500}>{display(conflict.field, conflict.serverValue)}</Text>
                </Stack>
                <Stack gap={2}>
                  <Text size="sm" c="dimmed">
                    {t('sync.localValue')}
                  </Text>
                  <Text fw={500}>{display(conflict.field, conflict.localValue)}</Text>
                </Stack>
              </Group>
              <Text size="sm" c="dimmed">
                {t('sync.submittedBy')} : {conflict.submittedBy} ·{' '}
                {new Date(conflict.detectedAt).toLocaleString(i18n.language)}
              </Text>
              {canResolve && (
                <Group justify="flex-end">
                  <Button
                    variant="default"
                    leftSection={<IconCheck size={18} />}
                    loading={busy && resolve.variables?.choice === 'server'}
                    disabled={busy}
                    onClick={() => resolve.mutate({ id: conflict.id, choice: 'server' })}
                  >
                    {t('sync.keepServer')}
                  </Button>
                  <Button
                    leftSection={<IconCloudUpload size={18} />}
                    loading={busy && resolve.variables?.choice === 'local'}
                    disabled={busy}
                    onClick={() => resolve.mutate({ id: conflict.id, choice: 'local' })}
                  >
                    {t('sync.applyLocal')}
                  </Button>
                </Group>
              )}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}
