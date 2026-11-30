import { Badge, Group, Select, Stack, Table, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconSearch } from '@tabler/icons-react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  EMPLOYEE_STATUSES,
  type EmployeeStatus,
  type EmployeeSummary,
  POPULATIONS,
  type Paginated,
  type Population,
  formatDate,
} from '@wcs-rh/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { Pager } from '../components/Pager';

const PAGE_SIZE = 25;
const STATUS_COLOR: Record<EmployeeStatus, string> = {
  ACTIVE: 'teal',
  EXITED: 'gray',
  ARCHIVED: 'dark',
};

export function EmployeesPage() {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const sites = useSites();
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [population, setPopulation] = useState<Population | null>(null);
  const [status, setStatus] = useState<EmployeeStatus | null>('ACTIVE');
  const [page, setPage] = useState(1);

  const query = { search: debouncedSearch, siteId, population, status, page, pageSize: PAGE_SIZE };
  const { data, error, isFetching } = useQuery({
    queryKey: ['employees', query],
    queryFn: () => gateway.get<Paginated<EmployeeSummary>>('/employees', query),
    placeholderData: keepPreviousData,
  });

  // Any filter change goes back to the first page.
  function filter<T>(setter: (v: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }

  return (
    <Stack>
      <Title order={2}>{t('employees.title')}</Title>
      <Group align="flex-end" wrap="wrap">
        <TextInput
          label={t('common.search')}
          placeholder={t('employees.searchPlaceholder')}
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => filter(setSearch)(e.currentTarget.value)}
          w={280}
        />
        <Select
          label={t('employees.site')}
          placeholder={t('common.all')}
          data={(sites.data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          value={siteId}
          onChange={filter(setSiteId)}
          clearable
          w={220}
        />
        <Select
          label={t('employees.population')}
          placeholder={t('common.all')}
          data={POPULATIONS.map((p) => ({ value: p, label: t(`employees.populations.${p}`) }))}
          value={population}
          onChange={(v) => filter(setPopulation)(v as Population | null)}
          clearable
          w={180}
        />
        <Select
          label={t('employees.status')}
          placeholder={t('common.all')}
          data={EMPLOYEE_STATUSES.map((s) => ({ value: s, label: t(`employees.statuses.${s}`) }))}
          value={status}
          onChange={(v) => filter(setStatus)(v as EmployeeStatus | null)}
          clearable
          w={160}
        />
      </Group>
      <ErrorAlert error={error} />
      <Table.ScrollContainer minWidth={800}>
        <Table striped highlightOnHover style={{ opacity: isFetching ? 0.6 : 1 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('employees.number')}</Table.Th>
              <Table.Th>{t('employees.name')}</Table.Th>
              <Table.Th>{t('employees.site')}</Table.Th>
              <Table.Th>{t('employees.department')}</Table.Th>
              <Table.Th>{t('employees.position')}</Table.Th>
              <Table.Th>{t('employees.population')}</Table.Th>
              <Table.Th>{t('employees.hireDate')}</Table.Th>
              <Table.Th>{t('employees.status')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data?.items.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={8}>{t('common.noData')}</Table.Td>
              </Table.Tr>
            )}
            {data?.items.map((e) => (
              <Table.Tr key={e.id}>
                <Table.Td ff="monospace">{e.employeeNumber}</Table.Td>
                <Table.Td>
                  {e.lastName.toUpperCase()} {e.firstNames}
                </Table.Td>
                <Table.Td>{e.site.code}</Table.Td>
                <Table.Td>{e.department?.name ?? '—'}</Table.Td>
                <Table.Td>{e.position?.title ?? '—'}</Table.Td>
                <Table.Td>{t(`employees.populations.${e.population}`)}</Table.Td>
                <Table.Td>{formatDate(e.hireDate)}</Table.Td>
                <Table.Td>
                  <Badge color={STATUS_COLOR[e.status]} variant="light">
                    {t(`employees.statuses.${e.status}`)}
                  </Badge>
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
