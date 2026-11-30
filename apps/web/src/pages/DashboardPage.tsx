import { Card, Group, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core';
import { useQueries } from '@tanstack/react-query';
import type { EmployeeSummary, Paginated } from '@wcs-rh/shared';
import { useTranslation } from 'react-i18next';
import { useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';

/** First landing page. Detailed indicators (story TB-01..03) come in sprint 5. */
export function DashboardPage() {
  const { t } = useTranslation();
  const { user, gateway, can } = useAuth();
  const sites = useSites();
  const canSeeEmployees = can('employee:read');

  const counts = useQueries({
    queries: (sites.data ?? []).map((site) => ({
      queryKey: ['headcount', site.id],
      queryFn: () =>
        gateway.get<Paginated<EmployeeSummary>>('/employees', {
          siteId: site.id,
          status: 'ACTIVE',
          pageSize: 1,
        }),
      enabled: canSeeEmployees,
    })),
  });
  const total = counts.reduce((sum, q) => sum + (q.data?.total ?? 0), 0);
  const loading = sites.isLoading || counts.some((q) => q.isLoading);

  return (
    <Stack>
      <Title order={2}>{t('dashboard.welcome', { name: user?.displayName })}</Title>
      <Text>{t('dashboard.yourRole', { role: user ? t(`roles.${user.role}`) : '' })}</Text>
      {sites.data && sites.data.length > 0 && (
        <Text c="dimmed">
          {t('dashboard.yourSites', { sites: sites.data.map((s) => s.code).join(', ') })}
        </Text>
      )}
      <ErrorAlert error={sites.error ?? counts.find((q) => q.error)?.error} />
      {canSeeEmployees && (
        <>
          <Card withBorder padding="lg" maw={320}>
            <Text c="dimmed" size="sm">
              {t('dashboard.headcount')}
            </Text>
            {loading ? (
              <Skeleton h={36} mt="xs" />
            ) : (
              <Text fz={36} fw={700}>
                {total}
              </Text>
            )}
          </Card>
          <Title order={4}>{t('dashboard.bySite')}</Title>
          <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 5 }}>
            {(sites.data ?? []).map((site, i) => (
              <Card key={site.id} withBorder padding="md">
                <Group justify="space-between">
                  <Text fw={600}>{site.code}</Text>
                  <Text size="xs" c="dimmed">
                    {site.name}
                  </Text>
                </Group>
                {counts[i]?.isLoading ? (
                  <Skeleton h={28} mt="xs" />
                ) : (
                  <Text fz={28} fw={700}>
                    {counts[i]?.data?.total ?? 0}
                  </Text>
                )}
              </Card>
            ))}
          </SimpleGrid>
        </>
      )}
      <Text size="sm" c="dimmed">
        {t('dashboard.comingSoon')}
      </Text>
    </Stack>
  );
}
