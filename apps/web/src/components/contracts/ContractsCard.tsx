import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconFilePlus, IconFileText, IconSend, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type AmendmentView,
  type ContractChainView,
  type ContractType,
  type ContractView,
  type EmployeeDetail,
  type TemplateView,
  CONTRACT_TYPES,
  createAmendmentRequestSchema,
  createContractRequestSchema,
  formatDate,
  formatMoney,
} from '@wcs-rh/shared';
import type { TFunction } from 'i18next';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../../auth/AuthProvider';
import { apiFieldErrors, fieldErrors, todayIso } from '../../forms';
import { FormStack } from '../FormStack';
import {
  CONTRACT_STATUS_COLOR,
  ContractErrorAlert,
  DocumentButtons,
  UploadButton,
  documentLinks,
  ruleViolations,
} from './common';

const SIGNED_ACCEPT = 'application/pdf,image/jpeg,image/png';
const TYPE_OF_POPULATION: Record<EmployeeDetail['population'], ContractType> = {
  PERMANENT: 'CDI',
  FIXED_TERM: 'CDD',
  DAILY: 'DAILY',
};

type ModalState =
  | { kind: 'create' }
  | { kind: 'generate'; contract: ContractView; amendment?: AmendmentView }
  | { kind: 'cancel'; contract: ContractView }
  | { kind: 'amendment'; contract: ContractView }
  | null;

/** Contracts of one employee: history, documents, signature and amendments (CT-02, CT-05). */
export function ContractsCard({ employee }: { employee: EmployeeDetail }) {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const [modal, setModal] = useState<ModalState>(null);
  const chain = useQuery({
    queryKey: ['contracts', employee.id],
    queryFn: () => gateway.get<ContractChainView>('/contracts', { employeeId: employee.id }),
  });
  const canWrite = can('contract:write');
  const contracts = [...(chain.data?.contracts ?? [])].reverse();
  const r = chain.data?.renewals;

  return (
    <Card withBorder>
      <Group justify="space-between" mb="sm" align="flex-start">
        <div>
          <Title order={4}>{t('contracts.title')}</Title>
          {r && (
            <Group gap="xs" mt={4}>
              <Text
                size="sm"
                c={r.used > r.max || r.totalMonths > r.maxTotalMonths ? 'red' : 'dimmed'}
              >
                {t('contracts.renewalCounter', {
                  used: r.used,
                  max: r.max,
                  total: r.totalMonths,
                  maxTotal: r.maxTotalMonths,
                })}
              </Text>
              {!r.rulesValidated && (
                <Badge size="xs" color="orange" variant="light">
                  {t('contracts.rulesPlaceholder')}
                </Badge>
              )}
            </Group>
          )}
        </div>
        <Group gap="xs">
          {can('contract:read') && (
            <Anchor component={Link} to="/deadlines" size="sm">
              {t('nav.deadlines')}
            </Anchor>
          )}
          {canWrite && employee.status === 'ACTIVE' && (
            <Button
              leftSection={<IconFilePlus size={16} />}
              onClick={() => setModal({ kind: 'create' })}
            >
              {t('contracts.newContract')}
            </Button>
          )}
        </Group>
      </Group>
      {chain.isLoading && <Loader size="sm" />}
      <ContractErrorAlert error={chain.error} />
      {chain.data && contracts.length === 0 && <Text c="dimmed">{t('contracts.none')}</Text>}
      <Stack gap="sm">
        {contracts.map((c) => (
          <ContractItem key={c.id} contract={c} employeeId={employee.id} onModal={setModal} />
        ))}
      </Stack>

      {modal?.kind === 'create' && (
        <ContractFormModal
          employee={employee}
          hasContracts={contracts.length > 0}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === 'generate' && (
        <GenerateModal
          employeeId={employee.id}
          contract={modal.contract}
          amendment={modal.amendment}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === 'cancel' && (
        <CancelModal
          employeeId={employee.id}
          contract={modal.contract}
          onClose={() => setModal(null)}
        />
      )}
      {modal?.kind === 'amendment' && (
        <AmendmentModal
          employeeId={employee.id}
          contract={modal.contract}
          onClose={() => setModal(null)}
        />
      )}
    </Card>
  );
}

/** Saves the answer in the cache of the record and refreshes what depends on it. */
function useContractMutation<T>(
  employeeId: string,
  successKey: string | ((result: ContractView) => string),
  mutationFn: (input: T) => Promise<ContractView>,
  onDone?: () => void,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['contracts', employeeId] });
      void queryClient.invalidateQueries({ queryKey: ['employee', employeeId] });
      void queryClient.invalidateQueries({ queryKey: ['contract-deadlines'] });
      notifications.show({
        color: 'teal',
        message: t(typeof successKey === 'string' ? successKey : successKey(result)),
      });
      onDone?.();
    },
  });
}

function period(t: TFunction, start: string, end: string | null): string {
  return end
    ? `${formatDate(start)} → ${formatDate(end)}`
    : t('contracts.periodOpen', { from: formatDate(start) });
}

function ContractItem({
  contract: c,
  employeeId,
  onModal,
}: {
  contract: ContractView;
  employeeId: string;
  onModal: (m: ModalState) => void;
}) {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const canWrite = can('contract:write');
  const send = useContractMutation<void>(employeeId, 'contracts.sent', () =>
    gateway.post<ContractView>(`/contracts/${c.id}/send`),
  );
  const sign = useContractMutation<File>(employeeId, 'contracts.signed', (file) =>
    gateway.upload<ContractView>(`/contracts/${c.id}/signed`, file),
  );
  const open = c.status === 'DRAFT' || c.status === 'SENT_FOR_SIGNATURE';
  const signable = c.status === 'SENT_FOR_SIGNATURE' || (c.status === 'DRAFT' && c.documents.docx);

  return (
    <Paper withBorder p="sm" opacity={c.status === 'CANCELLED' ? 0.6 : 1}>
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={2}>
          <Group gap="xs">
            <Text fw={600} ff="monospace">
              {c.number}
            </Text>
            <Badge variant="outline">{t(`contracts.types.${c.type}`)}</Badge>
            <Badge color={CONTRACT_STATUS_COLOR[c.status]} variant="light">
              {t(`contracts.statuses.${c.status}`)}
            </Badge>
            <Text size="sm" c="dimmed">
              {t(`contracts.kinds.${c.kind}`)}
            </Text>
          </Group>
          <Text size="sm">
            {period(t, c.startDate, c.endDate)}
            {c.trialEndDate && ` · ${t('contracts.trialEndDate')} : ${formatDate(c.trialEndDate)}`}
            {c.baseSalary && ` · ${formatMoney(c.baseSalary.amount, c.baseSalary.currency)}`}
          </Text>
          {c.template && (
            <Text size="xs" c="dimmed">
              {t('contracts.template')} : {c.template.name} (v{c.template.version})
            </Text>
          )}
        </Stack>
        <DocumentButtons links={documentLinks(`/contracts/${c.id}`, c.number, c.documents, t)} />
      </Group>

      {c.derogation && (
        <Text size="xs" c="orange.8" mt={4}>
          {t('contracts.derogation', {
            name: c.derogation.by ?? '—',
            date: formatDate(c.derogation.at),
            reason: c.derogation.reason,
          })}
        </Text>
      )}
      {c.cancelReason && (
        <Text size="xs" c="red" mt={4}>
          {t('contracts.cancelReason')} : {c.cancelReason}
        </Text>
      )}
      {c.documents.docx && !c.documents.pdf && open && (
        <Text size="xs" c="dimmed" mt={4}>
          {t('contracts.noPdf')}
        </Text>
      )}
      <ContractErrorAlert error={send.error ?? sign.error} />

      {canWrite && c.status !== 'CANCELLED' && (
        <Group gap="xs" mt="xs">
          {c.status === 'DRAFT' && (
            <Button
              size="xs"
              variant={c.documents.docx ? 'default' : 'filled'}
              leftSection={<IconFileText size={14} />}
              onClick={() => onModal({ kind: 'generate', contract: c })}
            >
              {t('contracts.generate')}
            </Button>
          )}
          {c.status === 'DRAFT' && c.documents.docx && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconSend size={14} />}
              loading={send.isPending}
              onClick={() => send.mutate()}
            >
              {t('contracts.send')}
            </Button>
          )}
          {signable && (
            <UploadButton
              label={t('contracts.attachSigned')}
              accept={SIGNED_ACCEPT}
              loading={sign.isPending}
              variant="filled"
              onFile={(file) => sign.mutate(file)}
            />
          )}
          {c.status === 'SIGNED' && (
            <Button
              size="xs"
              variant="light"
              onClick={() => onModal({ kind: 'amendment', contract: c })}
            >
              {t('contracts.newAmendment')}
            </Button>
          )}
          {open && can('contract:approve') && (
            <Button
              size="xs"
              variant="subtle"
              color="red"
              leftSection={<IconX size={14} />}
              onClick={() => onModal({ kind: 'cancel', contract: c })}
            >
              {t('contracts.cancel')}
            </Button>
          )}
        </Group>
      )}
      {signable && canWrite && (
        <Text size="xs" c="dimmed" mt={4}>
          {t('contracts.signedHelp')}
        </Text>
      )}

      {c.amendments.length > 0 && (
        <>
          <Divider my="xs" label={t('contracts.amendments')} labelPosition="left" />
          <Stack gap="xs">
            {c.amendments.map((a) => (
              <AmendmentItem
                key={a.id}
                contract={c}
                amendment={a}
                employeeId={employeeId}
                onModal={onModal}
              />
            ))}
          </Stack>
        </>
      )}
      {c.decisions.length > 0 && (
        <>
          <Divider my="xs" label={t('contracts.decisions')} labelPosition="left" />
          {c.decisions.map((d) => (
            <Text key={d.id} size="xs">
              {t('contracts.decisionLine', {
                decision: t(`contracts.deadlines.decisions.${d.decision}`),
                date: formatDate(d.decidedAt),
                name: d.decidedBy ?? '—',
              })}
              {d.note ? ` · ${d.note}` : ''}
            </Text>
          ))}
        </>
      )}
    </Paper>
  );
}

function AmendmentItem({
  contract,
  amendment: a,
  employeeId,
  onModal,
}: {
  contract: ContractView;
  amendment: AmendmentView;
  employeeId: string;
  onModal: (m: ModalState) => void;
}) {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const sign = useContractMutation<File>(employeeId, 'contracts.signed', (file) =>
    gateway.upload<ContractView>(`/contracts/amendments/${a.id}/signed`, file),
  );
  const cancel = useContractMutation<void>(employeeId, 'contracts.amendmentCancelled', () =>
    gateway.post<ContractView>(`/contracts/amendments/${a.id}/cancel`),
  );
  const draft = a.status === 'DRAFT';
  return (
    <Stack gap={2}>
      <Group justify="space-between" wrap="wrap">
        <Group gap="xs">
          <Text size="sm" ff="monospace">
            {a.number}
          </Text>
          <Badge size="sm" color={CONTRACT_STATUS_COLOR[a.status]} variant="light">
            {t(`contracts.statuses.${a.status}`)}
          </Badge>
          <Text size="sm">
            {formatDate(a.effectiveDate)} · {a.description}
            {a.baseSalary && ` · ${formatMoney(a.baseSalary.amount, a.baseSalary.currency)}`}
          </Text>
        </Group>
        <DocumentButtons
          links={documentLinks(`/contracts/amendments/${a.id}`, a.number, a.documents, t)}
        />
      </Group>
      <ContractErrorAlert error={sign.error ?? cancel.error} />
      {draft && can('contract:write') && (
        <Group gap="xs">
          <Button
            size="xs"
            variant={a.documents.docx ? 'default' : 'filled'}
            onClick={() => onModal({ kind: 'generate', contract, amendment: a })}
          >
            {t('contracts.generate')}
          </Button>
          {a.documents.docx && (
            <UploadButton
              label={t('contracts.attachSigned')}
              accept={SIGNED_ACCEPT}
              loading={sign.isPending}
              variant="filled"
              onFile={(file) => sign.mutate(file)}
            />
          )}
          <Button
            size="xs"
            variant="subtle"
            color="red"
            loading={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {t('contracts.cancelAmendment')}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

function ModalButtons({
  onCancel,
  loading,
  label,
}: {
  onCancel(): void;
  loading: boolean;
  label?: string;
}) {
  const { t } = useTranslation();
  return (
    <Group justify="flex-end" mt="sm">
      <Button variant="default" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
      <Button type="submit" loading={loading}>
        {label ?? t('common.save')}
      </Button>
    </Group>
  );
}

function ContractFormModal({
  employee,
  hasContracts,
  onClose,
}: {
  employee: EmployeeDetail;
  hasContracts: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [type, setType] = useState<ContractType>(TYPE_OF_POPULATION[employee.population]);
  const [startDate, setStartDate] = useState(hasContracts ? todayIso() : employee.hireDate);
  const [endDate, setEndDate] = useState('');
  const [trialMonths, setTrialMonths] = useState<number | string>(hasContracts ? 0 : 1);
  const [amount, setAmount] = useState<number | string>(employee.baseSalary?.amount ?? '');
  const [currency, setCurrency] = useState<'GNF' | 'USD'>(employee.baseSalary?.currency ?? 'GNF');
  const [derogationReason, setDerogationReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useContractMutation<unknown>(
    employee.id,
    'contracts.created',
    (body) => gateway.post<ContractView>('/contracts', body),
    onClose,
  );
  const rules = ruleViolations(save.error);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createContractRequestSchema.safeParse({
      employeeId: employee.id,
      type,
      startDate,
      endDate: type === 'CDI' ? undefined : endDate || undefined,
      trialMonths: Number(trialMonths) || 0,
      baseSalary: amount === '' ? undefined : { amount: Number(amount), currency },
      derogationReason: derogationReason.trim() || undefined,
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    save.mutate(parsed.data, { onError: (err) => setErrors(apiFieldErrors(err, t)) });
  }

  return (
    <Modal opened onClose={onClose} title={t('contracts.newContract')} size="lg">
      <FormStack onSubmit={onSubmit}>
        <SegmentedControl
          fullWidth
          value={type}
          onChange={(v) => setType(v as ContractType)}
          data={CONTRACT_TYPES.map((v) => ({ value: v, label: t(`contracts.types.${v}`) }))}
        />
        <Group grow align="flex-start">
          <TextInput
            type="date"
            required
            label={t('contracts.startDate')}
            value={startDate}
            onChange={(e) => setStartDate(e.currentTarget.value)}
            error={errors.startDate}
          />
          {type !== 'CDI' && (
            <TextInput
              type="date"
              required
              label={t('contracts.endDate')}
              value={endDate}
              onChange={(e) => setEndDate(e.currentTarget.value)}
              error={errors.endDate}
            />
          )}
        </Group>
        <NumberInput
          label={t('contracts.trialMonths')}
          min={0}
          max={12}
          step={0.5}
          decimalScale={1}
          value={trialMonths}
          onChange={setTrialMonths}
          error={errors.trialMonths}
        />
        <Group grow align="flex-start">
          <NumberInput
            required
            label={t('contracts.baseSalary')}
            min={0}
            thousandSeparator=" "
            value={amount}
            onChange={setAmount}
            error={errors.baseSalary ?? errors['baseSalary.amount']}
          />
          <Select
            label={t('contracts.currency')}
            data={['GNF', 'USD']}
            value={currency}
            allowDeselect={false}
            onChange={(v) => setCurrency((v as 'GNF' | 'USD') ?? 'GNF')}
          />
        </Group>
        <ContractErrorAlert error={save.error} />
        {(rules?.canOverride || derogationReason) && (
          <Textarea
            required
            label={t('contracts.derogationReason')}
            description={t('contracts.derogationHelp')}
            minRows={2}
            value={derogationReason}
            onChange={(e) => setDerogationReason(e.currentTarget.value)}
            error={errors.derogationReason}
          />
        )}
        <ModalButtons onCancel={onClose} loading={save.isPending} />
      </FormStack>
    </Modal>
  );
}

function GenerateModal({
  employeeId,
  contract,
  amendment,
  onClose,
}: {
  employeeId: string;
  contract: ContractView;
  amendment?: AmendmentView;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const templates = useQuery({
    queryKey: ['contract-templates'],
    queryFn: () => gateway.get<TemplateView[]>('/contract-templates'),
  });
  const usable = (templates.data ?? []).filter(
    (tpl) =>
      tpl.published &&
      (amendment
        ? tpl.kind === 'AMENDMENT' &&
          (tpl.contractType === null || tpl.contractType === contract.type)
        : tpl.kind === 'CONTRACT' && tpl.contractType === contract.type),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const templateId =
    chosen ?? usable.find((tpl) => tpl.language === 'fr')?.id ?? usable[0]?.id ?? null;
  const generate = useContractMutation<string>(
    employeeId,
    (result) => {
      const docs = amendment
        ? result.amendments.find((a) => a.id === amendment.id)?.documents
        : result.documents;
      return docs && !docs.pdf ? 'contracts.noPdf' : 'contracts.generated';
    },
    (id) =>
      gateway.post<ContractView>(
        amendment
          ? `/contracts/amendments/${amendment.id}/generate`
          : `/contracts/${contract.id}/generate`,
        { templateId: id },
      ),
    onClose,
  );

  return (
    <Modal opened onClose={onClose} title={t('contracts.generate')}>
      <FormStack
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (templateId) generate.mutate(templateId);
        }}
      >
        <Text size="sm" ff="monospace">
          {amendment?.number ?? contract.number}
        </Text>
        {templates.isLoading && <Loader size="sm" />}
        {templates.data && usable.length === 0 && (
          <Alert color="orange">{t('contracts.noTemplate')}</Alert>
        )}
        {usable.length > 0 && (
          <Select
            label={t('contracts.template')}
            allowDeselect={false}
            value={templateId}
            onChange={setChosen}
            data={usable.map((tpl) => ({
              value: tpl.id,
              label: `${tpl.name} · ${t(`contracts.templates.languages.${tpl.language}`)} · v${tpl.published!.version}`,
            }))}
          />
        )}
        <ContractErrorAlert error={generate.error} />
        <ModalButtons
          onCancel={onClose}
          loading={generate.isPending}
          label={t('contracts.generate')}
        />
      </FormStack>
    </Modal>
  );
}

function CancelModal({
  employeeId,
  contract,
  onClose,
}: {
  employeeId: string;
  contract: ContractView;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [reason, setReason] = useState('');
  const cancel = useContractMutation<string>(
    employeeId,
    'contracts.cancelled',
    (r) => gateway.post<ContractView>(`/contracts/${contract.id}/cancel`, { reason: r }),
    onClose,
  );
  return (
    <Modal opened onClose={onClose} title={`${t('contracts.cancel')} · ${contract.number}`}>
      <FormStack
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (reason.trim().length >= 3) cancel.mutate(reason.trim());
        }}
      >
        <Textarea
          required
          label={t('contracts.cancelReason')}
          minRows={2}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <ContractErrorAlert error={cancel.error} />
        <ModalButtons onCancel={onClose} loading={cancel.isPending} label={t('contracts.cancel')} />
      </FormStack>
    </Modal>
  );
}

function AmendmentModal({
  employeeId,
  contract,
  onClose,
}: {
  employeeId: string;
  contract: ContractView;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [effectiveDate, setEffectiveDate] = useState(todayIso());
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState<number | string>('');
  const [currency, setCurrency] = useState<'GNF' | 'USD'>(contract.baseSalary?.currency ?? 'GNF');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useContractMutation<unknown>(
    employeeId,
    'contracts.amendmentCreated',
    (body) => gateway.post<ContractView>(`/contracts/${contract.id}/amendments`, body),
    onClose,
  );

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createAmendmentRequestSchema.safeParse({
      effectiveDate,
      description,
      baseSalary: amount === '' ? undefined : { amount: Number(amount), currency },
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    save.mutate(parsed.data, {
      onError: (err) => {
        const fields = apiFieldErrors(err, t);
        if (err instanceof Error && 'code' in err && err.code === 'INVALID_PARAMS')
          fields.effectiveDate = t('errors.invalidDate');
        setErrors(fields);
      },
    });
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={`${t('contracts.newAmendment')} · ${contract.number}`}
      size="lg"
    >
      <FormStack onSubmit={onSubmit}>
        <TextInput
          type="date"
          required
          label={t('contracts.effectiveDate')}
          value={effectiveDate}
          onChange={(e) => setEffectiveDate(e.currentTarget.value)}
          error={errors.effectiveDate}
        />
        <Textarea
          required
          label={t('contracts.description')}
          minRows={3}
          value={description}
          onChange={(e) => setDescription(e.currentTarget.value)}
          error={errors.description}
        />
        <Group grow align="flex-start">
          <NumberInput
            label={t('contracts.newSalary')}
            min={0}
            thousandSeparator=" "
            value={amount}
            onChange={setAmount}
            error={errors['baseSalary.amount']}
          />
          <Select
            label={t('contracts.currency')}
            data={['GNF', 'USD']}
            value={currency}
            allowDeselect={false}
            onChange={(v) => setCurrency((v as 'GNF' | 'USD') ?? 'GNF')}
          />
        </Group>
        <ContractErrorAlert error={save.error} />
        <ModalButtons onCancel={onClose} loading={save.isPending} />
      </FormStack>
    </Modal>
  );
}
