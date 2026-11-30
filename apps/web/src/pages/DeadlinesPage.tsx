import {
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCalendarDue, IconFileSpreadsheet, IconTransform } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ContractView,
  type ConversionView,
  type Decision,
  type DeadlineKind,
  type DeadlineView,
  addDays,
  addMonths,
  decisionRequestSchema,
  formatDate,
} from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { errorKey } from '../api/errors';
import { useSites } from '../api/hooks';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { FormStack } from '../components/FormStack';
import { ContractErrorAlert, ruleViolations } from '../components/contracts/common';
import { todayIso } from '../forms';

const DECISION_COLOR: Record<Decision, string> = {
  CONFIRM: 'teal',
  EXTEND_TRIAL: 'blue',
  END_TRIAL: 'red',
  RENEW: 'blue',
  CONVERT: 'teal',
  NOT_RENEW: 'red',
};

/** Trial and contract ends to decide on (CT-04), and the moves to permanent contracts (CT-05). */
export function DeadlinesPage() {
  const { t } = useTranslation();
  return (
    <Stack>
      <Tabs defaultValue="deadlines" keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="deadlines" leftSection={<IconCalendarDue size={16} />}>
            {t('contracts.deadlines.title')}
          </Tabs.Tab>
          <Tabs.Tab value="conversions" leftSection={<IconTransform size={16} />}>
            {t('contracts.conversions.title')}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="deadlines">
          <DeadlinesTab />
        </Tabs.Panel>
        <Tabs.Panel value="conversions">
          <ConversionsTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function DaysBadge({ d }: { d: DeadlineView }) {
  const { t } = useTranslation();
  const label =
    d.daysLeft < 0
      ? t('contracts.deadlines.overdue', { count: -d.daysLeft })
      : d.daysLeft === 0
        ? t('contracts.deadlines.today')
        : t('contracts.deadlines.inDays', { count: d.daysLeft });
  return (
    <Badge
      color={d.overdue ? 'red' : d.alert ? 'orange' : 'gray'}
      variant={d.overdue ? 'filled' : 'light'}
    >
      {label}
    </Badge>
  );
}

function DeadlinesTab() {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const queryClient = useQueryClient();
  const sites = useSites();
  const [siteId, setSiteId] = useState<string | null>(null);
  const [kind, setKind] = useState<'ALL' | DeadlineKind>('ALL');
  const [horizon, setHorizon] = useState('90');
  const [selected, setSelected] = useState<string[]>([]);
  const [deciding, setDeciding] = useState<{ deadline: DeadlineView; decision: Decision } | null>(
    null,
  );
  const canWrite = can('contract:write');

  const query = { siteId, kind: kind === 'ALL' ? undefined : kind, horizonDays: horizon };
  const { data, error, isLoading } = useQuery({
    queryKey: ['contract-deadlines', query],
    queryFn: () => gateway.get<DeadlineView[]>('/contracts/deadlines', query),
  });
  const rows = data ?? [];
  const key = (d: DeadlineView) => `${d.contractId}:${d.kind}`;
  const confirmable = rows.filter((d) => d.kind === 'TRIAL_END' && d.allowed.includes('CONFIRM'));

  /** Confirms the selected trials one by one and says how many went through. */
  const bulkConfirm = useMutation({
    mutationFn: async (items: DeadlineView[]) => {
      const results = await Promise.allSettled(
        items.map((d) =>
          gateway.post(`/contracts/${d.contractId}/decisions`, { decision: 'CONFIRM' }),
        ),
      );
      return {
        ok: results.filter((r) => r.status === 'fulfilled').length,
        failed: results.filter((r) => r.status === 'rejected').length,
      };
    },
    onSuccess: (res) => {
      notifications.show({
        color: res.failed ? 'orange' : 'teal',
        message: t('contracts.deadlines.bulkDone', res),
      });
      setSelected([]);
      void queryClient.invalidateQueries({ queryKey: ['contract-deadlines'] });
      void queryClient.invalidateQueries({ queryKey: ['contracts'] });
    },
  });

  return (
    <Stack>
      <div>
        <Title order={2}>{t('contracts.deadlines.title')}</Title>
        <Text c="dimmed" size="sm">
          {t('contracts.deadlines.help')}
        </Text>
      </div>
      <Group align="flex-end" wrap="wrap">
        {(sites.data?.length ?? 0) > 1 && (
          <Select
            label={t('employees.site')}
            placeholder={t('common.all')}
            clearable
            value={siteId}
            onChange={setSiteId}
            data={(sites.data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        )}
        <SegmentedControl
          value={kind}
          onChange={(v) => setKind(v as 'ALL' | DeadlineKind)}
          data={[
            { value: 'ALL', label: t('common.all') },
            { value: 'TRIAL_END', label: t('contracts.deadlines.kinds.TRIAL_END') },
            { value: 'CONTRACT_END', label: t('contracts.deadlines.kinds.CONTRACT_END') },
          ]}
        />
        <Select
          label={t('contracts.deadlines.horizon')}
          w={140}
          allowDeselect={false}
          value={horizon}
          onChange={(v) => setHorizon(v ?? '90')}
          data={['30', '60', '90', '180'].map((v) => ({
            value: v,
            label: t('contracts.deadlines.horizonDays', { count: Number(v) }),
          }))}
        />
        {canWrite && selected.length > 0 && (
          <Button
            color="teal"
            loading={bulkConfirm.isPending}
            onClick={() => bulkConfirm.mutate(confirmable.filter((d) => selected.includes(key(d))))}
          >
            {t('contracts.deadlines.confirmSelected', { count: selected.length })}
          </Button>
        )}
      </Group>
      <ErrorAlert error={error} />
      {isLoading && <Loader />}
      {data && rows.length === 0 && <Text c="dimmed">{t('contracts.deadlines.none')}</Text>}
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={900}>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                {canWrite && (
                  <Table.Th w={40}>
                    <Checkbox
                      aria-label={t('contracts.deadlines.confirmSelected', {
                        count: confirmable.length,
                      })}
                      checked={confirmable.length > 0 && selected.length === confirmable.length}
                      indeterminate={selected.length > 0 && selected.length < confirmable.length}
                      disabled={confirmable.length === 0}
                      onChange={(e) =>
                        setSelected(e.currentTarget.checked ? confirmable.map(key) : [])
                      }
                    />
                  </Table.Th>
                )}
                <Table.Th>{t('contracts.deadlines.employee')}</Table.Th>
                <Table.Th>{t('contracts.number')}</Table.Th>
                <Table.Th>{t('contracts.deadlines.kind')}</Table.Th>
                <Table.Th>{t('contracts.deadlines.dueDate')}</Table.Th>
                <Table.Th />
                <Table.Th>{t('contracts.deadlines.renewals')}</Table.Th>
                {canWrite && <Table.Th>{t('common.actions')}</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((d) => (
                <Table.Tr key={key(d)} bg={d.overdue ? 'var(--mantine-color-red-0)' : undefined}>
                  {canWrite && (
                    <Table.Td>
                      {d.kind === 'TRIAL_END' && d.allowed.includes('CONFIRM') && (
                        <Checkbox
                          aria-label={d.employee.name}
                          checked={selected.includes(key(d))}
                          onChange={(e) =>
                            setSelected((s) =>
                              e.currentTarget.checked
                                ? [...s, key(d)]
                                : s.filter((k) => k !== key(d)),
                            )
                          }
                        />
                      )}
                    </Table.Td>
                  )}
                  <Table.Td>
                    <Anchor component={Link} to={`/employees/${d.employee.id}`} size="sm">
                      {d.employee.name}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {d.employee.employeeNumber} · {d.employee.siteCode}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" ff="monospace">
                      {d.contractNumber}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t(`contracts.types.${d.contractType}`)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{t(`contracts.deadlines.kinds.${d.kind}`)}</Table.Td>
                  <Table.Td>{formatDate(d.dueDate)}</Table.Td>
                  <Table.Td>
                    <DaysBadge d={d} />
                  </Table.Td>
                  <Table.Td>
                    {d.renewals && (
                      <Text size="sm" c={d.renewals.used >= d.renewals.max ? 'red' : undefined}>
                        {d.renewals.used} / {d.renewals.max}
                      </Text>
                    )}
                  </Table.Td>
                  {canWrite && (
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        {d.allowed.map((decision) => (
                          <Button
                            key={decision}
                            size="compact-xs"
                            variant="light"
                            color={DECISION_COLOR[decision]}
                            onClick={() => setDeciding({ deadline: d, decision })}
                          >
                            {t(`contracts.deadlines.decisions.${decision}`)}
                          </Button>
                        ))}
                      </Group>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {deciding && (
        <DecisionModal
          deadline={deciding.deadline}
          decision={deciding.decision}
          onClose={() => setDeciding(null)}
        />
      )}
    </Stack>
  );
}

function DecisionModal({
  deadline: d,
  decision,
  onClose,
}: {
  deadline: DeadlineView;
  decision: Decision;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [newEndDate, setNewEndDate] = useState(addDays(addMonths(addDays(d.dueDate, 1), 6), -1));
  const [derogationReason, setDerogationReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const noteRequired = decision === 'END_TRIAL' || decision === 'NOT_RENEW';

  const decide = useMutation({
    mutationFn: (body: unknown) =>
      gateway.post<ContractView>(`/contracts/${d.contractId}/decisions`, body),
    onSuccess: () => {
      const message =
        decision === 'RENEW' || decision === 'CONVERT'
          ? 'contracts.deadlines.draftCreated'
          : decision === 'END_TRIAL' || decision === 'NOT_RENEW'
            ? 'contracts.deadlines.exitReminder'
            : 'contracts.deadlines.decided';
      notifications.show({ color: 'teal', message: t(message), autoClose: 8000 });
      void queryClient.invalidateQueries({ queryKey: ['contract-deadlines'] });
      void queryClient.invalidateQueries({ queryKey: ['contracts', d.employee.id] });
      onClose();
    },
  });
  const rules = ruleViolations(decide.error);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = decisionRequestSchema.safeParse({
      decision,
      note: note.trim() || undefined,
      ...(decision === 'RENEW'
        ? { newEndDate, derogationReason: derogationReason.trim() || undefined }
        : {}),
    });
    setInvalid(!parsed.success);
    if (parsed.success) decide.mutate(parsed.data);
  }

  return (
    <Modal opened onClose={onClose} title={t(`contracts.deadlines.decisions.${decision}`)}>
      <FormStack onSubmit={onSubmit}>
        <Text size="sm">
          {d.employee.name} ·{' '}
          <Text span ff="monospace">
            {d.contractNumber}
          </Text>
        </Text>
        <Text size="sm" c="dimmed">
          {t(`contracts.deadlines.kinds.${d.kind}`)} : {formatDate(d.dueDate)}
        </Text>
        {decision === 'RENEW' && (
          <TextInput
            type="date"
            required
            label={t('contracts.deadlines.newEndDate')}
            value={newEndDate}
            onChange={(e) => setNewEndDate(e.currentTarget.value)}
          />
        )}
        <Textarea
          required={noteRequired}
          label={
            noteRequired ? t('contracts.deadlines.noteRequired') : t('contracts.deadlines.note')
          }
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          error={
            invalid && noteRequired && note.trim().length < 3 ? t('errors.required') : undefined
          }
        />
        <ContractErrorAlert error={decide.error} />
        {decision === 'RENEW' && (rules?.canOverride || derogationReason) && (
          <Textarea
            required
            label={t('contracts.derogationReason')}
            description={t('contracts.derogationHelp')}
            minRows={2}
            value={derogationReason}
            onChange={(e) => setDerogationReason(e.currentTarget.value)}
          />
        )}
        <Group justify="flex-end" mt="sm">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" color={DECISION_COLOR[decision]} loading={decide.isPending}>
            {t(`contracts.deadlines.decisions.${decision}`)}
          </Button>
        </Group>
      </FormStack>
    </Modal>
  );
}

function ConversionsTab() {
  const { t, i18n } = useTranslation();
  const { gateway } = useAuth();
  const sites = useSites();
  const [from, setFrom] = useState(`${todayIso().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayIso());
  const [siteId, setSiteId] = useState<string | null>(null);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const query = { from, to, siteId };
  const { data, error, isLoading } = useQuery({
    queryKey: ['contract-conversions', query],
    queryFn: () => gateway.get<ConversionView[]>('/contracts/conversions', query),
    enabled: valid,
  });
  const exporting = useMutation({
    mutationFn: () =>
      gateway.download(
        '/contracts/conversions/export',
        { ...query, lang: i18n.language },
        `conversions_${from}_${to}.xlsx`,
      ),
    onError: (e) => notifications.show({ color: 'red', message: t(errorKey(e)) }),
  });

  return (
    <Stack>
      <Title order={2}>{t('contracts.conversions.title')}</Title>
      <Group align="flex-end" wrap="wrap">
        <TextInput
          type="date"
          label={t('contracts.conversions.from')}
          value={from}
          onChange={(e) => setFrom(e.currentTarget.value)}
        />
        <TextInput
          type="date"
          label={t('contracts.conversions.to')}
          value={to}
          onChange={(e) => setTo(e.currentTarget.value)}
        />
        {(sites.data?.length ?? 0) > 1 && (
          <Select
            label={t('employees.site')}
            placeholder={t('common.all')}
            clearable
            value={siteId}
            onChange={setSiteId}
            data={(sites.data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        )}
        <Button
          variant="light"
          leftSection={<IconFileSpreadsheet size={16} />}
          disabled={!valid}
          loading={exporting.isPending}
          onClick={() => exporting.mutate()}
        >
          {t('contracts.conversions.export')}
        </Button>
      </Group>
      <ErrorAlert error={error} />
      {isLoading && valid && <Loader />}
      {data && data.length === 0 && <Text c="dimmed">{t('contracts.conversions.none')}</Text>}
      {data && data.length > 0 && (
        <Table.ScrollContainer minWidth={700}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('contracts.conversions.name')}</Table.Th>
                <Table.Th>{t('contracts.conversions.site')}</Table.Th>
                <Table.Th>{t('contracts.conversions.contract')}</Table.Th>
                <Table.Th>{t('contracts.conversions.fromType')}</Table.Th>
                <Table.Th>{t('contracts.conversions.startDate')}</Table.Th>
                <Table.Th>{t('contracts.conversions.status')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((c) => (
                <Table.Tr key={c.contractId}>
                  <Table.Td>
                    <Anchor component={Link} to={`/employees/${c.employee.id}`} size="sm">
                      {c.employee.name}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {c.employee.employeeNumber}
                    </Text>
                  </Table.Td>
                  <Table.Td>{c.siteCode}</Table.Td>
                  <Table.Td ff="monospace">{c.contractNumber}</Table.Td>
                  <Table.Td>{t(`contracts.types.${c.fromType}`)}</Table.Td>
                  <Table.Td>{formatDate(c.startDate)}</Table.Td>
                  <Table.Td>{t(`contracts.statuses.${c.status}`)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
