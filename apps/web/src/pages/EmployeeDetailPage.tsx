import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Timeline,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArchive,
  IconArrowsExchange,
  IconDoorExit,
  IconEdit,
  IconWifiOff,
} from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type EmployeeDetail,
  type EmployeeMovementView,
  type EmployeeSituation,
  type EmployeeStatus,
  exitRequestSchema,
  formatDate,
  formatMoney,
  movementRequestSchema,
  updateEmployeeRequestSchema,
} from '@wcs-rh/shared';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { useDepartments, usePositions, useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import {
  type AssignmentValues,
  AssignmentFields,
  type IdentityValues,
  IdentityFields,
} from '../components/EmployeeFields';
import { FormStack } from '../components/FormStack';
import { ContractsCard } from '../components/contracts/ContractsCard';
import { ErrorAlert } from '../components/ErrorAlert';
import { apiFieldErrors, fieldErrors, todayIso } from '../forms';

const STATUS_COLOR: Record<EmployeeStatus, string> = {
  ACTIVE: 'teal',
  EXITED: 'gray',
  ARCHIVED: 'dark',
};

export function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const [modal, setModal] = useState<'identity' | 'movement' | 'exit' | 'archive' | null>(null);

  const employee = useQuery({
    queryKey: ['employee', id],
    queryFn: () => gateway.get<EmployeeDetail>(`/employees/${id}`),
  });
  const history = useQuery({
    queryKey: ['employee-movements', id],
    queryFn: () => gateway.get<EmployeeMovementView[]>(`/employees/${id}/movements`),
  });

  if (employee.isLoading) return <Loader />;
  if (!employee.data) return <ErrorAlert error={employee.error} />;
  const e = employee.data;
  const canUpdate = can('employee:update');

  return (
    <Stack maw={1000}>
      <Anchor component={Link} to="/employees" size="sm">
        ← {t('employees.back')}
      </Anchor>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>
            {e.lastName.toUpperCase()} {e.firstNames}
          </Title>
          <Group gap="xs" mt={4}>
            <Text ff="monospace" c="dimmed">
              {e.employeeNumber}
            </Text>
            <Badge color={STATUS_COLOR[e.status]} variant="light">
              {t(`employees.statuses.${e.status}`)}
            </Badge>
            <Badge variant="outline">{e.site.code}</Badge>
          </Group>
        </div>
        {canUpdate && (
          <Group gap="xs">
            <Button
              variant="default"
              leftSection={<IconEdit size={16} />}
              onClick={() => setModal('identity')}
            >
              {t('common.edit')}
            </Button>
            {e.status === 'ACTIVE' && (
              <>
                <Button
                  leftSection={<IconArrowsExchange size={16} />}
                  onClick={() => setModal('movement')}
                >
                  {t('employees.newMovement')}
                </Button>
                <Button
                  variant="light"
                  color="red"
                  leftSection={<IconDoorExit size={16} />}
                  onClick={() => setModal('exit')}
                >
                  {t('employees.exit')}
                </Button>
              </>
            )}
            {e.status === 'EXITED' && (
              <Button
                variant="light"
                color="gray"
                leftSection={<IconArchive size={16} />}
                onClick={() => setModal('archive')}
              >
                {t('employees.archive')}
              </Button>
            )}
          </Group>
        )}
      </Group>

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder>
          <Title order={4} mb="sm">
            {t('employees.identity')}
          </Title>
          <Fields
            rows={[
              [t('employees.gender'), t(`employees.genders.${e.gender}`)],
              [t('employees.birthDate'), formatDate(e.birthDate)],
              [t('employees.nationality'), e.nationality],
              ...(e.idNumber !== undefined
                ? ([[t('employees.idNumber'), e.idNumber ?? '—']] as [string, string][])
                : []),
              [t('employees.phone'), e.phone ?? '—'],
              [t('employees.email'), e.email ?? '—'],
            ]}
          />
        </Card>
        <Card withBorder>
          <Title order={4} mb="sm">
            {t('employees.assignment')}
          </Title>
          <Fields
            rows={[
              [t('employees.site'), `${e.site.code} · ${e.site.name}`],
              [t('employees.department'), e.department?.name ?? '—'],
              [t('employees.position'), e.position?.title ?? '—'],
              [t('employees.population'), t(`employees.populations.${e.population}`)],
              [
                t('employees.manager'),
                e.manager ? (
                  <Anchor component={Link} to={`/employees/${e.manager.id}`}>
                    {e.manager.name}
                  </Anchor>
                ) : (
                  t('employees.noManager')
                ),
              ],
              [t('employees.hireDate'), formatDate(e.hireDate)],
              ...(e.exitDate
                ? ([
                    [t('employees.exitDate'), `${formatDate(e.exitDate)} · ${e.exitReason ?? ''}`],
                  ] as [string, string][])
                : []),
              ...(e.baseSalary
                ? ([
                    [
                      t('employees.baseSalary'),
                      formatMoney(e.baseSalary.amount, e.baseSalary.currency),
                    ],
                  ] as [string, string][])
                : []),
            ]}
          />
        </Card>
      </SimpleGrid>

      {can('contract:read') && <ContractsCard employee={e} />}

      <Card withBorder>
        <Group justify="space-between" mb="sm">
          <Title order={4}>{t('employees.history')}</Title>
          <SituationAt employeeId={id} />
        </Group>
        <ErrorAlert error={history.error} />
        <Timeline bulletSize={20} lineWidth={2} active={0}>
          {(history.data ?? []).map((m) => (
            <Timeline.Item
              key={m.id}
              title={
                <Group gap="xs">
                  <Text fw={600}>{t(`employees.movementTypes.${m.type}`)}</Text>
                  <Text c="dimmed" size="sm">
                    {formatDate(m.effectiveDate)}
                  </Text>
                  {m.offline && (
                    <Badge
                      size="xs"
                      variant="light"
                      color="orange"
                      leftSection={<IconWifiOff size={10} />}
                    >
                      {t('employees.madeOffline')}
                    </Badge>
                  )}
                </Group>
              }
            >
              <Text size="sm">
                {Object.entries(m.changes)
                  .filter(([, v]) => v !== null || m.type !== 'HIRE')
                  .map(
                    ([field, value]) =>
                      `${t(`employees.fields.${field}`)} : ${describe(field, value, m.labels, t)}`,
                  )
                  .join(' · ')}
              </Text>
              {(m.reason || m.createdBy) && (
                <Text size="xs" c="dimmed">
                  {[m.reason, m.createdBy].filter(Boolean).join(' · ')}
                </Text>
              )}
            </Timeline.Item>
          ))}
        </Timeline>
      </Card>

      {modal === 'identity' && <IdentityModal employee={e} onClose={() => setModal(null)} />}
      {modal === 'movement' && <MovementModal employee={e} onClose={() => setModal(null)} />}
      {modal === 'exit' && <ExitModal employee={e} onClose={() => setModal(null)} />}
      {modal === 'archive' && <ArchiveModal employee={e} onClose={() => setModal(null)} />}
    </Stack>
  );
}

function describe(
  field: string,
  value: string | null | undefined,
  labels: Record<string, string>,
  t: (k: string) => string,
): string {
  if (value === null || value === undefined) return '—';
  if (field === 'population') return t(`employees.populations.${value}`);
  if (field === 'status') return t(`employees.statuses.${value}`);
  return labels[value] ?? value;
}

function Fields({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <Stack gap={6}>
      {rows.map(([label, value]) => (
        <Group key={label} justify="space-between" wrap="nowrap" align="flex-start">
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <Text size="sm" ta="right">
            {value}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** "Situation on <date>" (DE-04 criterion 3). */
function SituationAt({ employeeId }: { employeeId: string }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [date, setDate] = useState('');
  const situation = useQuery({
    queryKey: ['employee-situation', employeeId, date],
    queryFn: () =>
      gateway.get<EmployeeSituation | null>(`/employees/${employeeId}/situation`, { date }),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const sites = useSites();
  const departments = useDepartments(situation.data?.siteId);
  const positions = usePositions(situation.data?.departmentId);
  const s = situation.data;
  return (
    <Group gap="xs" align="center">
      <TextInput
        type="date"
        size="xs"
        aria-label={t('employees.situationAt')}
        leftSection={null}
        value={date}
        onChange={(e) => setDate(e.currentTarget.value)}
      />
      {date && situation.isFetched && (
        <Text size="xs" c="dimmed">
          {s
            ? [
                t(`employees.statuses.${s.status}`),
                sites.data?.find((x) => x.id === s.siteId)?.code,
                departments.data?.find((x) => x.id === s.departmentId)?.name,
                positions.data?.find((x) => x.id === s.positionId)?.title,
                t(`employees.populations.${s.population}`),
              ]
                .filter(Boolean)
                .join(' · ')
            : '—'}
        </Text>
      )}
      {!date && (
        <Text size="xs" c="dimmed">
          {t('employees.situationAt')}
        </Text>
      )}
    </Group>
  );
}

function useEmployeeMutation(
  employeeId: string,
  successKey: string,
  onDone: () => void,
  mutationFn: (body: unknown) => Promise<EmployeeDetail>,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (updated) => {
      queryClient.setQueryData(['employee', employeeId], updated);
      void queryClient.invalidateQueries({ queryKey: ['employee-movements', employeeId] });
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      notifications.show({ color: 'teal', message: t(successKey) });
      onDone();
    },
  });
}

function IdentityModal({ employee, onClose }: { employee: EmployeeDetail; onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [values, setValues] = useState<IdentityValues>({
    lastName: employee.lastName,
    firstNames: employee.firstNames,
    gender: employee.gender,
    birthDate: employee.birthDate,
    nationality: employee.nationality,
    phone: employee.phone ?? '',
    email: employee.email ?? '',
    idNumber: employee.idNumber ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useEmployeeMutation(employee.id, 'employees.updated', onClose, (body) =>
    gateway.patch<EmployeeDetail>(`/employees/${employee.id}`, body),
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const { idNumber, ...rest } = values;
    const parsed = updateEmployeeRequestSchema.safeParse({
      ...rest,
      ...(employee.idNumber !== undefined ? { idNumber } : {}),
      rowVersion: employee.rowVersion,
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    save.mutate(parsed.data, { onError: (err) => setErrors(apiFieldErrors(err, t)) });
  }

  return (
    <Modal opened onClose={onClose} title={t('employees.identity')} size="lg">
      <FormStack onSubmit={onSubmit}>
        <ErrorAlert error={save.error} />
        <IdentityFields
          values={values}
          onChange={(p) => setValues((v) => ({ ...v, ...p }))}
          errors={errors}
          showIdNumber={employee.idNumber !== undefined}
        />
        <ModalButtons onCancel={onClose} loading={save.isPending} />
      </FormStack>
    </Modal>
  );
}

function MovementModal({ employee, onClose }: { employee: EmployeeDetail; onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const initial: AssignmentValues = {
    siteId: employee.site.id,
    departmentId: employee.department?.id ?? null,
    positionId: employee.position?.id ?? null,
    population: employee.population,
    managerId: employee.managerId,
  };
  const [values, setValues] = useState<AssignmentValues>(initial);
  const [effectiveDate, setEffectiveDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useEmployeeMutation(employee.id, 'employees.moved', onClose, (body) =>
    gateway.post<EmployeeDetail>(`/employees/${employee.id}/movements`, body),
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const changes = Object.fromEntries(
      (Object.keys(values) as (keyof AssignmentValues)[])
        .filter((k) => values[k] !== initial[k])
        .map((k) => [k, values[k]]),
    );
    const parsed = movementRequestSchema.safeParse({ changes, effectiveDate, reason });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    save.mutate(parsed.data, { onError: (err) => setErrors(apiFieldErrors(err, t)) });
  }

  return (
    <Modal opened onClose={onClose} title={t('employees.newMovement')} size="lg">
      <FormStack onSubmit={onSubmit}>
        <Text size="sm" c="dimmed">
          {t('employees.movementHelp')}
        </Text>
        <ErrorAlert error={save.error} />
        {errors.changes && (
          <Text c="red" size="sm">
            {errors.changes}
          </Text>
        )}
        <AssignmentFields
          values={values}
          onChange={(p) => setValues((v) => ({ ...v, ...p }))}
          errors={errors}
          excludeEmployeeId={employee.id}
          managerLabel={employee.manager?.name ?? null}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput
            type="date"
            label={t('employees.effectiveDate')}
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.currentTarget.value)}
            error={errors.effectiveDate}
            required
          />
        </SimpleGrid>
        <Textarea
          label={t('employees.reason')}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          error={errors.reason}
          required
          autosize
          minRows={2}
        />
        <ModalButtons onCancel={onClose} loading={save.isPending} />
      </FormStack>
    </Modal>
  );
}

function ExitModal({ employee, onClose }: { employee: EmployeeDetail; onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [exitDate, setExitDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useEmployeeMutation(employee.id, 'employees.exited', onClose, (body) =>
    gateway.post<EmployeeDetail>(`/employees/${employee.id}/exit`, body),
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = exitRequestSchema.safeParse({ exitDate, reason });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    save.mutate(parsed.data);
  }

  return (
    <Modal opened onClose={onClose} title={t('employees.exit')}>
      <FormStack onSubmit={onSubmit}>
        <ErrorAlert error={save.error} />
        <TextInput
          type="date"
          label={t('employees.exitDate')}
          value={exitDate}
          onChange={(e) => setExitDate(e.currentTarget.value)}
          error={errors.exitDate}
          required
        />
        <Textarea
          label={t('employees.exitReason')}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          error={errors.reason}
          required
          autosize
          minRows={2}
        />
        <ModalButtons onCancel={onClose} loading={save.isPending} color="red" />
      </FormStack>
    </Modal>
  );
}

function ArchiveModal({ employee, onClose }: { employee: EmployeeDetail; onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const save = useEmployeeMutation(employee.id, 'employees.archived', onClose, () =>
    gateway.post<EmployeeDetail>(`/employees/${employee.id}/archive`, {}),
  );
  return (
    <Modal opened onClose={onClose} title={t('employees.archive')}>
      <Stack>
        <ErrorAlert error={save.error} />
        <Text size="sm">{t('employees.archiveConfirm')}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button color="gray" onClick={() => save.mutate(undefined)} loading={save.isPending}>
            {t('employees.archive')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function ModalButtons({
  onCancel,
  loading,
  color,
}: {
  onCancel(): void;
  loading: boolean;
  color?: string;
}) {
  const { t } = useTranslation();
  return (
    <Group justify="flex-end">
      <Button variant="default" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" loading={loading} color={color}>
        {t('common.save')}
      </Button>
    </Group>
  );
}
