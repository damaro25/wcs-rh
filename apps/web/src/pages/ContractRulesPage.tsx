import {
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  NumberInput,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCircleCheck, IconPlus } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ContractRuleDomain,
  type RuleParams,
  type RuleSetView,
  CONTRACT_RULE_DOMAINS,
  formatDate,
} from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { FormStack } from '../components/FormStack';
import { ContractErrorAlert } from '../components/contracts/common';
import { todayIso } from '../forms';

type FixedTerm = RuleParams<'FIXED_TERM_CONTRACT'>;
type Trial = RuleParams<'TRIAL_PERIOD'>;

const DEFAULT_CATEGORIES = ['WORKER', 'SUPERVISOR', 'MANAGER'];

/** Fixed-term and trial period rules, versioned by date, with the legal status (CT-03). */
export function ContractRulesPage() {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const { data, error, isLoading } = useQuery({
    queryKey: ['contract-rules'],
    queryFn: () => gateway.get<RuleSetView[]>('/contract-rules'),
  });
  return (
    <Stack maw={1000}>
      <div>
        <Title order={2}>{t('contracts.rules.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('contracts.rules.help')}
        </Text>
      </div>
      <ErrorAlert error={error} />
      {isLoading && <Loader />}
      {data &&
        CONTRACT_RULE_DOMAINS.map((domain) => (
          <DomainCard
            key={domain}
            domain={domain}
            versions={data.filter((r) => r.domain === domain)}
          />
        ))}
    </Stack>
  );
}

function useCategoryLabel() {
  const { t } = useTranslation();
  return (c: string) => t(`contracts.rules.categories.${c}`, { defaultValue: c });
}

function Summary({ rule }: { rule: RuleSetView }) {
  const { t } = useTranslation();
  const category = useCategoryLabel();
  if (rule.domain === 'FIXED_TERM_CONTRACT') {
    const p = rule.params as FixedTerm;
    return (
      <Stack gap={2}>
        <Text size="sm">
          {t('contracts.rules.maxTotalMonths')} : <b>{p.maxTotalMonths}</b>
        </Text>
        <Text size="sm">
          {t('contracts.rules.maxRenewals')} : <b>{p.maxRenewals}</b>
        </Text>
        <Text size="sm">
          {t('contracts.rules.alertDays')} : <b>{p.alertDaysBeforeEnd.join(', ')}</b>
        </Text>
      </Stack>
    );
  }
  const p = rule.params as Trial;
  return (
    <Stack gap={2}>
      {Object.entries(p.byCategory).map(([c, v]) => (
        <Text size="sm" key={c}>
          {category(c)} : <b>{v.months}</b> {t('contracts.rules.months').toLowerCase()}
          {v.renewable ? ` · ${t('contracts.rules.renewable')}` : ''}
        </Text>
      ))}
      <Text size="sm">
        {t('contracts.rules.alertDays')} : <b>{p.alertDaysBeforeEnd.join(', ')}</b>
      </Text>
    </Stack>
  );
}

function LegalBadge({ rule }: { rule: RuleSetView }) {
  const { t } = useTranslation();
  return (
    <Badge color={rule.legalStatus === 'VALIDATED' ? 'teal' : 'orange'} variant="light">
      {t(`contracts.rules.legal.${rule.legalStatus}`)}
    </Badge>
  );
}

function DomainCard({ domain, versions }: { domain: ContractRuleDomain; versions: RuleSetView[] }) {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const current = versions.find((v) => v.current) ?? versions[versions.length - 1];
  const canApprove = can('rule:approve');
  const validate = useMutation({
    mutationFn: (id: string) => gateway.post<RuleSetView>(`/contract-rules/${id}/validate`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['contract-rules'] });
      notifications.show({ color: 'teal', message: t('contracts.rules.validated') });
    },
  });
  const periodOf = (r: RuleSetView) =>
    r.validTo
      ? t('contracts.rules.period', { from: formatDate(r.validFrom), to: formatDate(r.validTo) })
      : t('contracts.rules.periodOpen', { from: formatDate(r.validFrom) });

  return (
    <Card withBorder>
      <Group justify="space-between" align="flex-start" mb="sm">
        <Title order={4}>{t(`contracts.rules.domains.${domain}`)}</Title>
        {canApprove && (
          <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEditing(true)}>
            {t('contracts.rules.newVersion')}
          </Button>
        )}
      </Group>
      {current && (
        <Stack gap="xs">
          <Group gap="xs">
            <Badge color="blue">{t('contracts.rules.current')}</Badge>
            <Text size="sm" c="dimmed">
              {periodOf(current)}
            </Text>
            <LegalBadge rule={current} />
          </Group>
          <Summary rule={current} />
          {current.note && (
            <Text size="xs" c="dimmed">
              {current.note}
            </Text>
          )}
        </Stack>
      )}
      <ContractErrorAlert error={validate.error} />
      {versions.length > 0 && (
        <>
          <Text fw={600} size="sm" mt="md" mb={4}>
            {t('contracts.rules.history')}
          </Text>
          <Table>
            <Table.Tbody>
              {versions.map((v) => (
                <Table.Tr key={v.id}>
                  <Table.Td>{periodOf(v)}</Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {v.current && (
                        <Badge size="sm" color="blue">
                          {t('contracts.rules.current')}
                        </Badge>
                      )}
                      <LegalBadge rule={v} />
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Summary rule={v} />
                  </Table.Td>
                  <Table.Td>
                    {canApprove && v.legalStatus === 'PLACEHOLDER' && (
                      <Button
                        size="xs"
                        variant="light"
                        color="teal"
                        leftSection={<IconCircleCheck size={14} />}
                        loading={validate.isPending && validate.variables === v.id}
                        onClick={() => validate.mutate(v.id)}
                      >
                        {t('contracts.rules.validate')}
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
      {editing && current && (
        <RuleVersionModal domain={domain} current={current} onClose={() => setEditing(false)} />
      )}
    </Card>
  );
}

function parseDays(text: string): number[] {
  return text
    .split(/[,;\s]+/)
    .map((x) => Number(x))
    .filter((x) => Number.isInteger(x) && x > 0)
    .sort((a, b) => b - a);
}

function RuleVersionModal({
  domain,
  current,
  onClose,
}: {
  domain: ContractRuleDomain;
  current: RuleSetView;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const queryClient = useQueryClient();
  const category = useCategoryLabel();
  const fixed = current.params as FixedTerm;
  const trial = current.params as Trial;
  const [validFrom, setValidFrom] = useState(todayIso());
  const [note, setNote] = useState('');
  const [maxTotalMonths, setMaxTotalMonths] = useState<number | string>(fixed.maxTotalMonths ?? 24);
  const [maxRenewals, setMaxRenewals] = useState<number | string>(fixed.maxRenewals ?? 1);
  const [alertDays, setAlertDays] = useState(
    (
      (domain === 'FIXED_TERM_CONTRACT' ? fixed.alertDaysBeforeEnd : trial.alertDaysBeforeEnd) ?? []
    ).join(', '),
  );
  const categories = Array.from(
    new Set([...DEFAULT_CATEGORIES, ...Object.keys(trial.byCategory ?? {})]),
  );
  const [byCategory, setByCategory] = useState<Trial['byCategory']>(
    Object.fromEntries(
      categories.map((c) => [c, trial.byCategory?.[c] ?? { months: 1, renewable: false }]),
    ),
  );
  const save = useMutation({
    mutationFn: (body: unknown) => gateway.post<RuleSetView>('/contract-rules', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['contract-rules'] });
      notifications.show({ color: 'teal', message: t('contracts.rules.created'), autoClose: 8000 });
      onClose();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const alertDaysBeforeEnd = parseDays(alertDays);
    const params =
      domain === 'FIXED_TERM_CONTRACT'
        ? {
            maxTotalMonths: Number(maxTotalMonths),
            maxRenewals: Number(maxRenewals),
            alertDaysBeforeEnd,
          }
        : { byCategory, alertDaysBeforeEnd };
    save.mutate({ domain, params, validFrom, note: note.trim() || undefined });
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={`${t('contracts.rules.newVersion')} · ${t(`contracts.rules.domains.${domain}`)}`}
      size="lg"
    >
      <FormStack onSubmit={onSubmit}>
        <TextInput
          type="date"
          required
          label={t('contracts.rules.validFrom')}
          value={validFrom}
          onChange={(e) => setValidFrom(e.currentTarget.value)}
        />
        {domain === 'FIXED_TERM_CONTRACT' ? (
          <Group grow>
            <NumberInput
              required
              min={1}
              label={t('contracts.rules.maxTotalMonths')}
              value={maxTotalMonths}
              onChange={setMaxTotalMonths}
            />
            <NumberInput
              required
              min={0}
              label={t('contracts.rules.maxRenewals')}
              value={maxRenewals}
              onChange={setMaxRenewals}
            />
          </Group>
        ) : (
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('contracts.rules.category')}</Table.Th>
                <Table.Th>{t('contracts.rules.months')}</Table.Th>
                <Table.Th>{t('contracts.rules.renewable')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {categories.map((c) => (
                <Table.Tr key={c}>
                  <Table.Td>{category(c)}</Table.Td>
                  <Table.Td>
                    <NumberInput
                      aria-label={`${category(c)} ${t('contracts.rules.months')}`}
                      min={0.5}
                      step={0.5}
                      decimalScale={1}
                      value={byCategory[c]?.months}
                      onChange={(v) =>
                        setByCategory((b) => ({ ...b, [c]: { ...b[c]!, months: Number(v) || 0 } }))
                      }
                    />
                  </Table.Td>
                  <Table.Td>
                    <Checkbox
                      aria-label={`${category(c)} ${t('contracts.rules.renewable')}`}
                      checked={byCategory[c]?.renewable ?? false}
                      onChange={(e) => {
                        const renewable = e.currentTarget.checked;
                        setByCategory((b) => ({ ...b, [c]: { ...b[c]!, renewable } }));
                      }}
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        <TextInput
          required
          label={t('contracts.rules.alertDays')}
          value={alertDays}
          onChange={(e) => setAlertDays(e.currentTarget.value)}
        />
        <Textarea
          label={t('contracts.rules.note')}
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <ContractErrorAlert error={save.error} />
        <Group justify="flex-end" mt="sm">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('common.save')}
          </Button>
        </Group>
      </FormStack>
    </Modal>
  );
}
