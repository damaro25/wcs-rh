import { AppShell, Burger, Button, Group, NavLink, Stack, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import {
  IconCalendarDue,
  IconDashboard,
  IconFileText,
  IconGavel,
  IconGitMerge,
  IconLogout,
  IconShieldCheck,
  IconUsers,
  IconUsersGroup,
} from '@tabler/icons-react';
import type { Permission } from '@wcs-rh/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { LanguageSwitcher } from './LanguageSwitcher';
import { SyncStatusBadge } from './SyncStatusBadge';

interface NavItem {
  to: string;
  labelKey: string;
  icon: ReactNode;
  /** Every permission listed is required. */
  permission?: Permission | Permission[];
}

const NAV: NavItem[] = [
  { to: '/', labelKey: 'nav.dashboard', icon: <IconDashboard size={20} /> },
  {
    to: '/employees',
    labelKey: 'nav.employees',
    icon: <IconUsersGroup size={20} />,
    permission: 'employee:read',
  },
  {
    to: '/deadlines',
    labelKey: 'nav.deadlines',
    icon: <IconCalendarDue size={20} />,
    permission: 'contract:read',
  },
  {
    to: '/contract-templates',
    labelKey: 'nav.templates',
    icon: <IconFileText size={20} />,
    permission: 'template:read',
  },
  {
    to: '/contract-rules',
    labelKey: 'nav.rules',
    icon: <IconGavel size={20} />,
    permission: ['contract:read', 'template:read'],
  },
  {
    to: '/conflicts',
    labelKey: 'nav.conflicts',
    icon: <IconGitMerge size={20} />,
    permission: 'sync.conflict:read',
  },
  { to: '/users', labelKey: 'nav.users', icon: <IconUsers size={20} />, permission: 'user:read' },
  {
    to: '/audit',
    labelKey: 'nav.audit',
    icon: <IconShieldCheck size={20} />,
    permission: 'audit:read',
  },
];

export function AppLayout() {
  const { t } = useTranslation();
  const { user, logout, can } = useAuth();
  const [opened, { toggle, close }] = useDisclosure();
  const location = useLocation();

  return (
    <AppShell
      header={{ height: 64 }}
      navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="md"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group wrap="nowrap">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menu" />
            <Title order={3}>{t('common.appName')}</Title>
            <SyncStatusBadge />
          </Group>
          <Group wrap="nowrap" gap="sm">
            <LanguageSwitcher />
            <Text size="sm" visibleFrom="sm">
              {user?.displayName} · {user ? t(`roles.${user.role}`) : ''}
            </Text>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="sm">
        <Stack justify="space-between" h="100%">
          <Stack gap={4}>
            {NAV.filter((item) => [item.permission ?? []].flat().every((p) => can(p))).map(
              (item) => (
                <NavLink
                  key={item.to}
                  component={Link}
                  to={item.to}
                  label={t(item.labelKey)}
                  leftSection={item.icon}
                  active={
                    item.to === '/'
                      ? location.pathname === '/'
                      : location.pathname.startsWith(item.to)
                  }
                  onClick={close}
                />
              ),
            )}
          </Stack>
          <Button
            variant="subtle"
            color="gray"
            leftSection={<IconLogout size={18} />}
            onClick={() => void logout()}
          >
            {t('common.logout')}
          </Button>
        </Stack>
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}
