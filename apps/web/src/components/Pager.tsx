import { Group, Pagination, Text } from '@mantine/core';
import { useTranslation } from 'react-i18next';

export function Pager(props: {
  page: number;
  pageSize: number;
  total: number;
  onChange(page: number): void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  return (
    <Group justify="space-between">
      <Text size="sm" c="dimmed">
        {t('common.total', { count: props.total })}
      </Text>
      <Pagination value={props.page} total={pages} onChange={props.onChange} size="sm" />
    </Group>
  );
}
