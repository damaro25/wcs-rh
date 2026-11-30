import {
  Accordion,
  Badge,
  Button,
  Card,
  Code,
  Group,
  Loader,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconFilePlus } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type ContractType,
  type TemplateKind,
  type TemplateLanguage,
  type TemplateVersionStatus,
  type TemplateView,
  CONTRACT_TYPES,
  MERGE_FIELDS,
  TEMPLATE_KINDS,
  TEMPLATE_LANGUAGES,
  createTemplateRequestSchema,
  formatDate,
} from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';
import { FormStack } from '../components/FormStack';
import {
  ContractErrorAlert,
  DocumentButtons,
  UploadButton,
  useFieldLabel,
} from '../components/contracts/common';
import { apiFieldErrors, fieldErrors } from '../forms';

const VERSION_COLOR: Record<TemplateVersionStatus, string> = {
  DRAFT: 'gray',
  PUBLISHED: 'teal',
  RETIRED: 'dark',
};
const DOCX_ACCEPT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx';

/** Word templates of contracts and amendments, with versions and preview (CT-01). */
export function TemplatesPage() {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const label = useFieldLabel();
  const [creating, setCreating] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ['contract-templates'],
    queryFn: () => gateway.get<TemplateView[]>('/contract-templates'),
  });

  return (
    <Stack maw={1100}>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>{t('contracts.templates.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('contracts.templates.help')} <Code>{'{{employee.lastName}}'}</Code>
          </Text>
        </div>
        {can('template:manage') && (
          <Button leftSection={<IconFilePlus size={16} />} onClick={() => setCreating(true)}>
            {t('contracts.templates.newTemplate')}
          </Button>
        )}
      </Group>
      <Accordion variant="contained">
        <Accordion.Item value="fields">
          <Accordion.Control>{t('contracts.templates.availableFields')}</Accordion.Control>
          <Accordion.Panel>
            <Table>
              <Table.Tbody>
                {MERGE_FIELDS.map((f) => (
                  <Table.Tr key={f}>
                    <Table.Td>
                      <Code>{`{{${f}}}`}</Code>
                    </Table.Td>
                    <Table.Td>{label(f)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      <ErrorAlert error={error} />
      {isLoading && <Loader />}
      {data && data.length === 0 && <Text c="dimmed">{t('contracts.templates.none')}</Text>}
      {(data ?? []).map((tpl) => (
        <TemplateCard key={tpl.id} template={tpl} />
      ))}
      {creating && <CreateTemplateModal onClose={() => setCreating(false)} />}
    </Stack>
  );
}

function TemplateCard({ template: tpl }: { template: TemplateView }) {
  const { t } = useTranslation();
  const { gateway, can } = useAuth();
  const queryClient = useQueryClient();
  const label = useFieldLabel();
  const canManage = can('template:manage');
  const refresh = (updated: TemplateView, message: string) => {
    queryClient.setQueryData<TemplateView[]>(['contract-templates'], (list) =>
      list?.map((x) => (x.id === updated.id ? updated : x)),
    );
    notifications.show({ color: 'teal', message: t(message) });
  };
  const upload = useMutation({
    mutationFn: (file: File) =>
      gateway.upload<TemplateView>(`/contract-templates/${tpl.id}/versions`, file),
    onSuccess: (updated) => refresh(updated, 'contracts.templates.uploaded'),
  });
  const publish = useMutation({
    mutationFn: (versionId: string) =>
      gateway.post<TemplateView>(`/contract-templates/versions/${versionId}/publish`),
    onSuccess: (updated) => refresh(updated, 'contracts.templates.published'),
  });

  return (
    <Card withBorder>
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Group gap="xs">
            <Text fw={600}>{tpl.name}</Text>
            <Badge variant="outline">{tpl.code}</Badge>
            <Badge variant="light">{t(`contracts.templates.kinds.${tpl.kind}`)}</Badge>
            <Badge variant="light" color="gray">
              {tpl.contractType
                ? t(`contracts.types.${tpl.contractType}`)
                : t('contracts.templates.anyType')}
            </Badge>
            <Badge variant="light" color="grape">
              {t(`contracts.templates.languages.${tpl.language}`)}
            </Badge>
          </Group>
        </div>
        {canManage && (
          <UploadButton
            label={t('contracts.templates.upload')}
            accept={DOCX_ACCEPT}
            loading={upload.isPending}
            onFile={(file) => upload.mutate(file)}
          />
        )}
      </Group>
      <ContractErrorAlert error={upload.error ?? publish.error} />
      {tpl.versions.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('contracts.templates.noVersion')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={700}>
          <Table>
            <Table.Tbody>
              {tpl.versions.map((v) => (
                <Table.Tr key={v.id}>
                  <Table.Td w={110}>
                    {t('contracts.templates.version', { version: v.version })}
                  </Table.Td>
                  <Table.Td w={110}>
                    <Badge color={VERSION_COLOR[v.status]} variant="light">
                      {t(`contracts.templates.statuses.${v.status}`)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{v.fileName}</Text>
                    <Text size="xs" c="dimmed">
                      {formatDate(v.createdAt)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Tooltip multiline w={320} label={v.fields.map(label).join(', ') || '—'}>
                      <Text size="sm" td="underline dotted">
                        {t('contracts.templates.fields')} : {v.fields.length}
                      </Text>
                    </Tooltip>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <DocumentButtons
                        links={[
                          {
                            label: t('contracts.templates.preview'),
                            path: `/contract-templates/versions/${v.id}/preview?format=pdf`,
                            fileName: `apercu_${tpl.code}_v${v.version}.pdf`,
                          },
                          {
                            label: t('contracts.templates.previewWord'),
                            path: `/contract-templates/versions/${v.id}/preview?format=docx`,
                            fileName: `apercu_${tpl.code}_v${v.version}.docx`,
                          },
                          {
                            label: t('contracts.templates.download'),
                            path: `/contract-templates/versions/${v.id}/file`,
                            fileName: `${tpl.code}_${tpl.language}_v${v.version}.docx`,
                          },
                        ]}
                      />
                      {canManage && v.status !== 'PUBLISHED' && (
                        <Button
                          size="xs"
                          loading={publish.isPending && publish.variables === v.id}
                          onClick={() => publish.mutate(v.id)}
                        >
                          {t('contracts.templates.publish')}
                        </Button>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Card>
  );
}

function CreateTemplateModal({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TemplateKind>('CONTRACT');
  const [contractType, setContractType] = useState<ContractType | null>('CDD');
  const [language, setLanguage] = useState<TemplateLanguage>('fr');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (body: unknown) => gateway.post<TemplateView>('/contract-templates', body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['contract-templates'] });
      notifications.show({ color: 'teal', message: t('contracts.templates.created') });
      onClose();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createTemplateRequestSchema.safeParse({
      code,
      name,
      kind,
      contractType,
      language,
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues, t));
    setErrors({});
    create.mutate(parsed.data, { onError: (err) => setErrors(apiFieldErrors(err, t)) });
  }

  return (
    <Modal opened onClose={onClose} title={t('contracts.templates.newTemplate')}>
      <FormStack onSubmit={onSubmit}>
        <TextInput
          required
          label={t('contracts.templates.code')}
          value={code}
          onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
          error={errors.code}
        />
        <TextInput
          required
          label={t('contracts.templates.name')}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          error={errors.name}
        />
        <Select
          label={t('contracts.templates.kind')}
          allowDeselect={false}
          value={kind}
          onChange={(v) => {
            const next = (v as TemplateKind) ?? 'CONTRACT';
            setKind(next);
            setContractType(next === 'AMENDMENT' ? null : (contractType ?? 'CDD'));
          }}
          data={TEMPLATE_KINDS.map((k) => ({
            value: k,
            label: t(`contracts.templates.kinds.${k}`),
          }))}
        />
        <Select
          label={t('contracts.templates.contractType')}
          clearable={kind === 'AMENDMENT'}
          placeholder={t('contracts.templates.anyType')}
          value={contractType}
          onChange={(v) => setContractType(v as ContractType | null)}
          data={CONTRACT_TYPES.map((c) => ({ value: c, label: t(`contracts.types.${c}`) }))}
          error={errors.contractType}
        />
        <Select
          label={t('contracts.templates.language')}
          allowDeselect={false}
          value={language}
          onChange={(v) => setLanguage((v as TemplateLanguage) ?? 'fr')}
          data={TEMPLATE_LANGUAGES.map((l) => ({
            value: l,
            label: t(`contracts.templates.languages.${l}`),
          }))}
        />
        <ErrorAlert error={create.error} />
        <Group justify="flex-end" mt="sm">
          <Button variant="default" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={create.isPending}>
            {t('common.create')}
          </Button>
        </Group>
      </FormStack>
    </Modal>
  );
}
