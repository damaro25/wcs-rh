import {
  Alert,
  Button,
  Group,
  List,
  Modal,
  SimpleGrid,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type BulkMovementResult, bulkMovementRequestSchema } from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { fieldErrors, todayIso } from '../forms';
import { type AssignmentValues, AssignmentFields } from './EmployeeFields';
import { FormStack } from './FormStack';
import { ErrorAlert } from './ErrorAlert';

const EMPTY: AssignmentValues = {
  siteId: null,
  departmentId: null,
  positionId: null,
  population: null,
  managerId: null,
};

/**
 * Same movement for many records (DE-06): the officer first checks how many records will change,
 * then applies. Only the fields filled in are changed.
 */
export function BulkMovementModal(props: {
  employeeIds: string[];
  defaultSiteId: string | null;
  onClose(applied: boolean): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<AssignmentValues>({ ...EMPTY, siteId: props.defaultSiteId });
  const [effectiveDate, setEffectiveDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<BulkMovementResult | null>(null);

  const run = useMutation({
    mutationFn: (body: unknown) =>
      gateway.post<BulkMovementResult>('/employees/bulk-movement', body),
    onSuccess: (result) => {
      if (result.dryRun) {
        setPreview(result);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['employees'] });
      notifications.show({
        color: 'teal',
        message: t('employees.bulkDone', { count: result.changed.length }),
      });
      props.onClose(true);
    },
  });

  function body(dryRun: boolean) {
    // The site only narrows the department list: it is not changed in bulk unless a department is chosen.
    const changes = Object.fromEntries(
      Object.entries(values).filter(
        ([k, v]) => v !== null && (k !== 'siteId' || values.departmentId !== null),
      ),
    );
    return bulkMovementRequestSchema.safeParse({
      employeeIds: props.employeeIds,
      changes,
      effectiveDate,
      reason,
      dryRun,
    });
  }

  function check(event: FormEvent) {
    event.preventDefault();
    const parsed = body(true);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    run.mutate(parsed.data);
  }

  function apply() {
    const parsed = body(false);
    if (parsed.success) run.mutate(parsed.data);
  }

  return (
    <Modal
      opened
      onClose={() => props.onClose(false)}
      title={t('employees.bulkTitle', { count: props.employeeIds.length })}
      size="lg"
    >
      <FormStack onSubmit={check}>
        <ErrorAlert error={run.error} />
        {errors.changes && (
          <Text c="red" size="sm">
            {errors.changes}
          </Text>
        )}
        <AssignmentFields
          values={values}
          onChange={(p) => {
            setPreview(null);
            setValues((v) => ({ ...v, ...p }));
          }}
          errors={errors}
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

        {preview && (
          <Alert color={preview.changed.length ? 'blue' : 'orange'}>
            <Text size="sm" fw={600}>
              {t('employees.bulkPreviewResult', {
                changed: preview.changed.length,
                skipped: preview.skipped.length,
              })}
            </Text>
            {preview.skipped.length > 0 && (
              <List size="xs" mt="xs">
                {[...new Set(preview.skipped.map((s) => s.reason))].map((reasonKey) => (
                  <List.Item key={reasonKey}>
                    {t(reasonKey)} ({preview.skipped.filter((s) => s.reason === reasonKey).length})
                  </List.Item>
                ))}
              </List>
            )}
          </Alert>
        )}

        <Group justify="flex-end">
          <Button variant="default" onClick={() => props.onClose(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            type="submit"
            variant={preview ? 'default' : 'filled'}
            loading={run.isPending && !preview}
          >
            {t('employees.bulkPreview')}
          </Button>
          {preview && preview.changed.length > 0 && (
            <Button onClick={apply} loading={run.isPending}>
              {t('employees.bulkApply', { count: preview.changed.length })}
            </Button>
          )}
        </Group>
      </FormStack>
    </Modal>
  );
}
