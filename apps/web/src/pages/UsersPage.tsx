import {
  Badge,
  Button,
  Group,
  Menu,
  Modal,
  MultiSelect,
  PasswordInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useDebouncedValue, useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconDots, IconPlus, IconSearch } from '@tabler/icons-react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  EMPLOYEE_BOUND_ROLES,
  type Paginated,
  ROLES,
  type Role,
  SITE_BOUND_ROLES,
  SUPPORTED_LOCALES,
  type UserSummary,
  createUserRequestSchema,
  formatDate,
} from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type SiteView, useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { Pager } from '../components/Pager';

const PAGE_SIZE = 25;
const LOCALE_LABELS: Record<(typeof SUPPORTED_LOCALES)[number], string> = {
  fr: 'Français',
  en: 'English',
  zh: '中文',
};

export function UsersPage() {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const queryClient = useQueryClient();
  const sites = useSites();
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [role, setRole] = useState<Role | null>(null);
  const [page, setPage] = useState(1);
  const [createOpened, createModal] = useDisclosure(false);
  const [resetTarget, setResetTarget] = useState<UserSummary | null>(null);
  const canManage = can('user:manage');

  const query = { search: debouncedSearch, role, page, pageSize: PAGE_SIZE };
  const { data, error } = useQuery({
    queryKey: ['users', query],
    queryFn: () => gateway.get<Paginated<UserSummary>>('/users', query),
    placeholderData: keepPreviousData,
  });

  const toggleActive = useMutation({
    mutationFn: (u: UserSummary) =>
      gateway.patch<UserSummary>(`/users/${u.id}`, { isActive: !u.isActive }),
    onSuccess: () => {
      notifications.show({ color: 'teal', message: t('users.updated') });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (e) => notifications.show({ color: 'red', message: t(errorKey(e)) }),
  });

  const siteCodes = new Map((sites.data ?? []).map((s) => [s.id, s.code]));

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('users.title')}</Title>
        {canManage && (
          <Button leftSection={<IconPlus size={18} />} onClick={createModal.open}>
            {t('users.newUser')}
          </Button>
        )}
      </Group>
      <Group align="flex-end">
        <TextInput
          label={t('common.search')}
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
          w={260}
        />
        <Select
          label={t('users.role')}
          placeholder={t('common.all')}
          data={ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) }))}
          value={role}
          onChange={(v) => {
            setRole(v as Role | null);
            setPage(1);
          }}
          clearable
          w={220}
        />
      </Group>
      <ErrorAlert error={error} />
      <Table.ScrollContainer minWidth={760}>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('users.login')}</Table.Th>
              <Table.Th>{t('users.displayName')}</Table.Th>
              <Table.Th>{t('users.role')}</Table.Th>
              <Table.Th>{t('users.sites')}</Table.Th>
              <Table.Th>{t('users.lastLogin')}</Table.Th>
              <Table.Th>{t('employees.status')}</Table.Th>
              {canManage && <Table.Th>{t('common.actions')}</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data?.items.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td ff="monospace">{u.login}</Table.Td>
                <Table.Td>{u.displayName}</Table.Td>
                <Table.Td>{t(`roles.${u.role}`)}</Table.Td>
                <Table.Td>
                  {u.siteIds.map((id) => siteCodes.get(id) ?? '?').join(', ') || '—'}
                </Table.Td>
                <Table.Td>{u.lastLoginAt ? formatDate(u.lastLoginAt) : t('users.never')}</Table.Td>
                <Table.Td>
                  <Badge color={u.isActive ? 'teal' : 'gray'} variant="light">
                    {u.isActive ? t('common.active') : t('common.inactive')}
                  </Badge>
                </Table.Td>
                {canManage && (
                  <Table.Td>
                    <Menu position="bottom-end">
                      <Menu.Target>
                        <Button variant="subtle" size="xs" aria-label={t('common.actions')}>
                          <IconDots size={18} />
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item onClick={() => setResetTarget(u)}>
                          {t('users.resetPassword')}
                        </Menu.Item>
                        <Menu.Item
                          color={u.isActive ? 'red' : undefined}
                          onClick={() => toggleActive.mutate(u)}
                        >
                          {u.isActive ? t('users.disable') : t('users.enable')}
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />}
      {canManage && (
        <CreateUserModal
          opened={createOpened}
          onClose={createModal.close}
          sites={sites.data ?? []}
        />
      )}
      {canManage && <ResetPasswordModal user={resetTarget} onClose={() => setResetTarget(null)} />}
    </Stack>
  );
}

function errorKey(error: unknown): string {
  return typeof error === 'object' && error !== null && 'messageKey' in error
    ? String((error as { messageKey: unknown }).messageKey)
    : 'errors.unexpected';
}

function CreateUserModal(props: { opened: boolean; onClose(): void; sites: SiteView[] }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const queryClient = useQueryClient();
  const [login, setLogin] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('EMPLOYEE');
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [employeeId, setEmployeeId] = useState('');
  const [locale, setLocale] = useState<(typeof SUPPORTED_LOCALES)[number]>('fr');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [validation, setValidation] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: unknown) => gateway.post<UserSummary>('/users', body),
    onSuccess: () => {
      notifications.show({ color: 'teal', message: t('users.created') });
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      reset();
      props.onClose();
    },
  });

  function reset() {
    setLogin('');
    setDisplayName('');
    setEmail('');
    setRole('EMPLOYEE');
    setSiteIds([]);
    setEmployeeId('');
    setLocale('fr');
    setTemporaryPassword('');
    setValidation(null);
    create.reset();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createUserRequestSchema.safeParse({
      login,
      displayName,
      email: email || undefined,
      role,
      siteIds,
      employeeId: employeeId.trim() || null,
      locale,
      temporaryPassword,
    });
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'errors.validation';
      setValidation(message.includes('.') ? t(message) : t('errors.validation'));
      return;
    }
    setValidation(null);
    create.mutate(parsed.data);
  }

  return (
    <Modal opened={props.opened} onClose={props.onClose} title={t('users.newUser')} size="lg">
      <Stack component="form" onSubmit={onSubmit}>
        <ErrorAlert error={create.error} />
        {validation && (
          <Text c="red" size="sm" role="alert">
            {validation}
          </Text>
        )}
        <Group grow>
          <TextInput
            label={t('users.login')}
            value={login}
            onChange={(e) => setLogin(e.currentTarget.value)}
            required
          />
          <TextInput
            label={t('users.displayName')}
            value={displayName}
            onChange={(e) => setDisplayName(e.currentTarget.value)}
            required
          />
        </Group>
        <Group grow>
          <TextInput
            label={t('users.email')}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
          />
          <Select
            label={t('users.locale')}
            data={SUPPORTED_LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
            value={locale}
            onChange={(v) => v && setLocale(v as typeof locale)}
            allowDeselect={false}
          />
        </Group>
        <Select
          label={t('users.role')}
          data={ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) }))}
          value={role}
          onChange={(v) => v && setRole(v as Role)}
          allowDeselect={false}
        />
        <MultiSelect
          label={t('users.sites')}
          description={SITE_BOUND_ROLES.includes(role) ? t('users.sitesHelp') : undefined}
          data={props.sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          value={siteIds}
          onChange={setSiteIds}
          required={SITE_BOUND_ROLES.includes(role)}
        />
        {EMPLOYEE_BOUND_ROLES.includes(role) && (
          <TextInput
            label={t('users.employeeLink')}
            description={t('users.employeeLinkHelp')}
            value={employeeId}
            onChange={(e) => setEmployeeId(e.currentTarget.value)}
            required
          />
        )}
        <PasswordInput
          label={t('users.temporaryPassword')}
          description={t('users.temporaryPasswordHelp')}
          value={temporaryPassword}
          onChange={(e) => setTemporaryPassword(e.currentTarget.value)}
          autoComplete="new-password"
          required
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={props.onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={create.isPending}>
            {t('common.create')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ResetPasswordModal(props: { user: UserSummary | null; onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [password, setPassword] = useState('');
  const reset = useMutation({
    mutationFn: () =>
      gateway.post<void>(`/users/${props.user!.id}/reset-password`, {
        temporaryPassword: password,
      }),
    onSuccess: () => {
      notifications.show({ color: 'teal', message: t('users.passwordReset') });
      close();
    },
  });

  function close() {
    setPassword('');
    reset.reset();
    props.onClose();
  }

  return (
    <Modal
      opened={props.user !== null}
      onClose={close}
      title={`${t('users.resetPassword')} · ${props.user?.login ?? ''}`}
    >
      <Stack
        component="form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          reset.mutate();
        }}
      >
        <ErrorAlert error={reset.error} />
        <PasswordInput
          label={t('users.temporaryPassword')}
          description={t('users.temporaryPasswordHelp')}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          autoComplete="new-password"
          required
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={reset.isPending}>
            {t('common.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
