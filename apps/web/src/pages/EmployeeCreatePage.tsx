import {
  Anchor,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type DuplicateCandidate,
  type EmployeeDetail,
  createEmployeeRequestSchema,
} from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth/AuthProvider';
import {
  type AssignmentValues,
  AssignmentFields,
  type IdentityValues,
  IdentityFields,
} from '../components/EmployeeFields';
import { DuplicateWarning } from '../components/DuplicateWarning';
import { FormStack } from '../components/FormStack';
import { ErrorAlert } from '../components/ErrorAlert';
import { apiFieldErrors, fieldErrors, todayIso } from '../forms';

const EMPTY_IDENTITY: IdentityValues = {
  lastName: '',
  firstNames: '',
  gender: '',
  birthDate: '',
  nationality: 'GN',
  phone: '',
  email: '',
  idNumber: '',
};

export function EmployeeCreatePage() {
  const { t } = useTranslation();
  const { gateway, can, user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [identity, setIdentity] = useState<IdentityValues>(EMPTY_IDENTITY);
  const [assignment, setAssignment] = useState<AssignmentValues>({
    siteId: user?.siteIds.length === 1 ? user.siteIds[0]! : null,
    departmentId: null,
    positionId: null,
    population: 'PERMANENT',
    managerId: null,
  });
  const [employeeNumber, setEmployeeNumber] = useState('');
  const [hireDate, setHireDate] = useState(todayIso());
  const [salary, setSalary] = useState<number | ''>('');
  const [currency, setCurrency] = useState<'GNF' | 'USD'>('GNF');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [duplicates, setDuplicates] = useState<DuplicateCandidate[] | null>(null);
  const canSalary = can('employee.salary:update');

  const create = useMutation({
    mutationFn: (body: unknown) => gateway.post<EmployeeDetail>('/employees', body),
    onSuccess: (created) => {
      notifications.show({ color: 'teal', message: t('employees.created') });
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      navigate(`/employees/${created.id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'POSSIBLE_DUPLICATE') {
        setDuplicates(error.details.candidates as DuplicateCandidate[]);
        return;
      }
      setErrors(apiFieldErrors(error, t));
    },
  });

  function submit(acknowledgeDuplicates: boolean) {
    const parsed = createEmployeeRequestSchema.safeParse({
      ...identity,
      // An empty date is a missing field, not a badly typed one.
      birthDate: identity.birthDate || undefined,
      ...assignment,
      employeeNumber,
      hireDate: hireDate || undefined,
      idNumber: identity.idNumber,
      phone: identity.phone,
      email: identity.email,
      baseSalary: canSalary && salary !== '' ? { amount: salary, currency } : undefined,
      acknowledgeDuplicates,
    });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error.issues, t));
      return;
    }
    setErrors({});
    create.mutate(parsed.data);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setDuplicates(null);
    submit(false);
  }

  const genericError =
    create.error instanceof ApiError &&
    ['POSSIBLE_DUPLICATE', 'VALIDATION_ERROR', 'INVALID_REFERENCE'].includes(create.error.code)
      ? null
      : create.error;

  return (
    <FormStack onSubmit={onSubmit} maw={900}>
      <Anchor component={Link} to="/employees" size="sm">
        ← {t('employees.back')}
      </Anchor>
      <Title order={2}>{t('employees.newEmployee')}</Title>
      <ErrorAlert error={genericError} />
      {duplicates && (
        <DuplicateWarning
          candidates={duplicates}
          onConfirm={() => submit(true)}
          confirming={create.isPending}
        />
      )}

      <Paper withBorder p="md">
        <Title order={4} mb="sm">
          {t('employees.identity')}
        </Title>
        <Stack>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              label={t('employees.number')}
              value={employeeNumber}
              onChange={(e) => setEmployeeNumber(e.currentTarget.value.toUpperCase())}
              error={errors.employeeNumber}
              required
              autoFocus
            />
          </SimpleGrid>
          <IdentityFields
            values={identity}
            onChange={(p) => setIdentity((v) => ({ ...v, ...p }))}
            errors={errors}
            showIdNumber
          />
        </Stack>
      </Paper>

      <Paper withBorder p="md">
        <Title order={4} mb="sm">
          {t('employees.assignment')}
        </Title>
        <Stack>
          <AssignmentFields
            values={assignment}
            onChange={(p) => setAssignment((v) => ({ ...v, ...p }))}
            errors={errors}
            required
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              type="date"
              label={t('employees.hireDate')}
              value={hireDate}
              onChange={(e) => setHireDate(e.currentTarget.value)}
              error={errors.hireDate}
              required
            />
          </SimpleGrid>
          {canSalary && (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <NumberInput
                label={t('employees.baseSalary')}
                value={salary}
                onChange={(v) => setSalary(typeof v === 'number' ? v : '')}
                min={0}
                thousandSeparator=" "
                error={errors['baseSalary.amount']}
              />
              <Select
                label={t('employees.currency')}
                data={['GNF', 'USD']}
                value={currency}
                onChange={(v) => setCurrency((v as 'GNF' | 'USD') ?? 'GNF')}
                allowDeselect={false}
              />
            </SimpleGrid>
          )}
        </Stack>
      </Paper>

      <Group justify="flex-end">
        <Button variant="default" component={Link} to="/employees">
          {t('common.cancel')}
        </Button>
        <Button type="submit" loading={create.isPending}>
          {t('common.create')}
        </Button>
      </Group>
    </FormStack>
  );
}
