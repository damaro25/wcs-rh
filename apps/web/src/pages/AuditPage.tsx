import { Alert, Button, Code, Group, Stack, Table, Title } from '@mantine/core';
import { IconShieldCheck } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import type { Paginated } from '@wcs-rh/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { Pager } from '../components/Pager';

interface AuditEntryView {
  seq: string;
  occurredAt: string;
  actorLogin: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityId: string | null;
}

const PAGE_SIZE = 50;

export function AuditPage() {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [page, setPage] = useState(1);
  const { data, error } = useQuery({
    queryKey: ['audit', page],
    queryFn: () => gateway.get<Paginated<AuditEntryView>>('/audit', { page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });
  const verify = useMutation({
    mutationFn: () => gateway.get<{ checked: number; brokenAtSeq: string | null }>('/audit/verify'),
  });

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('audit.title')}</Title>
        <Button
          leftSection={<IconShieldCheck size={18} />}
          onClick={() => verify.mutate()}
          loading={verify.isPending}
        >
          {t('audit.verify')}
        </Button>
      </Group>
      <ErrorAlert error={error ?? verify.error} />
      {verify.data &&
        (verify.data.brokenAtSeq === null ? (
          <Alert color="teal" title={t('audit.chainOk')}>
            {t('audit.checked', { count: verify.data.checked })}
          </Alert>
        ) : (
          <Alert color="red" title={t('audit.chainBroken', { seq: verify.data.brokenAtSeq })}>
            {t('audit.checked', { count: verify.data.checked })}
          </Alert>
        ))}
      <Table.ScrollContainer minWidth={720}>
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>#</Table.Th>
              <Table.Th>{t('audit.when')}</Table.Th>
              <Table.Th>{t('audit.who')}</Table.Th>
              <Table.Th>{t('audit.action')}</Table.Th>
              <Table.Th>{t('audit.entity')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data?.items.map((a) => (
              <Table.Tr key={a.seq}>
                <Table.Td>{a.seq}</Table.Td>
                <Table.Td>{new Date(a.occurredAt).toLocaleString()}</Table.Td>
                <Table.Td>
                  {a.actorLogin ?? '—'}
                  {a.actorRole ? ` (${t(`roles.${a.actorRole}`)})` : ''}
                </Table.Td>
                <Table.Td>
                  <Code>{a.action}</Code>
                </Table.Td>
                <Table.Td>
                  {a.entity}
                  {a.entityId ? ` · ${a.entityId.slice(0, 8)}` : ''}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
    </Stack>
  );
}
