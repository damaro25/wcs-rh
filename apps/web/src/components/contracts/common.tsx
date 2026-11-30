import { Alert, Button, FileButton, Group, List, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconPaperclip } from '@tabler/icons-react';
import type { ContractStatus, RuleViolation } from '@wcs-rh/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api';
import { errorKey } from '../../api/errors';
import { useAuth } from '../../auth/AuthProvider';

export const CONTRACT_STATUS_COLOR: Record<ContractStatus, string> = {
  DRAFT: 'gray',
  SENT_FOR_SIGNATURE: 'blue',
  SIGNED: 'teal',
  CANCELLED: 'red',
};

/** Label of a merge field ("employee.idNumber" → "N° de pièce d'identité"). */
export function useFieldLabel() {
  const { t } = useTranslation();
  return (field: string) =>
    t(`contracts.fields.${field.replace(/\./g, '_')}`, { defaultValue: field });
}

/** Contract violations of the rules, when the server refused or asks for a reason. */
export function ruleViolations(
  error: unknown,
): { violations: RuleViolation[]; canOverride: boolean } | null {
  if (!(error instanceof ApiError) || error.code !== 'RULE_VIOLATION') return null;
  return {
    violations: (error.details.violations as RuleViolation[] | undefined) ?? [],
    canOverride: error.details.canOverride === true,
  };
}

/** Error of the contracts module, with the fields, tag errors or broken rules it names. */
export function ContractErrorAlert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const label = useFieldLabel();
  if (!error) return null;
  const d = error instanceof ApiError ? error.details : {};
  const fields = Array.isArray(d.fields) ? (d.fields as string[]).map(label).join(', ') : '';
  const details = Array.isArray(d.details) ? (d.details as string[]).join(' ; ') : '';
  const rules = ruleViolations(error);
  return (
    <Alert color={rules?.canOverride ? 'orange' : 'red'} role="alert">
      <Text size="sm">
        {t(errorKey(error), { fields, details, defaultValue: t('errors.unexpected') })}
      </Text>
      {rules && rules.violations.length > 0 && (
        <List size="sm" mt={4}>
          {rules.violations.map((v) => (
            <List.Item key={v.rule}>
              {t(`contracts.violations.${v.rule}`, { limit: v.limit, actual: v.actual })}
            </List.Item>
          ))}
        </List>
      )}
    </Alert>
  );
}

/** One-click file choice that sends the file at once (signed copy, Word template). */
export function UploadButton({
  label,
  accept,
  onFile,
  loading,
  variant = 'light',
}: {
  label: string;
  accept: string;
  onFile: (file: File) => void;
  loading?: boolean;
  variant?: string;
}) {
  return (
    <FileButton onChange={(file) => file && onFile(file)} accept={accept}>
      {(props) => (
        <Button
          {...props}
          size="xs"
          variant={variant}
          loading={loading}
          leftSection={<IconPaperclip size={14} />}
        >
          {label}
        </Button>
      )}
    </FileButton>
  );
}

export interface DocumentLink {
  label: string;
  path: string;
  fileName: string;
}

/** Download buttons for the documents of a contract or an amendment. */
export function DocumentButtons({ links }: { links: DocumentLink[] }) {
  const { t } = useTranslation();
  const { gateway } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  if (links.length === 0) return null;
  const download = async (link: DocumentLink) => {
    setBusy(link.path);
    try {
      await gateway.download(link.path, undefined, link.fileName);
    } catch (error) {
      notifications.show({ color: 'red', message: t(errorKey(error)) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Group gap={4}>
      {links.map((link) => (
        <Button
          key={link.path}
          size="xs"
          variant="subtle"
          leftSection={<IconDownload size={14} />}
          loading={busy === link.path}
          onClick={() => void download(link)}
        >
          {link.label}
        </Button>
      ))}
    </Group>
  );
}

/** File name of a stored document, with the right extension. */
export function documentLinks(
  base: string,
  number: string,
  documents: { docx: boolean; pdf: boolean; signed: string | null },
  t: (key: string) => string,
): DocumentLink[] {
  const links: DocumentLink[] = [];
  if (documents.docx)
    links.push({
      label: t('contracts.downloadWord'),
      path: `${base}/documents/docx`,
      fileName: `${number}.docx`,
    });
  if (documents.pdf)
    links.push({
      label: t('contracts.downloadPdf'),
      path: `${base}/documents/pdf`,
      fileName: `${number}.pdf`,
    });
  if (documents.signed !== null) {
    const ext = documents.signed.split('.').pop()?.toLowerCase() ?? 'pdf';
    links.push({
      label: t('contracts.downloadSigned'),
      path: `${base}/documents/signed`,
      fileName: `${number}_signe.${['pdf', 'jpg', 'jpeg', 'png'].includes(ext) ? ext : 'pdf'}`,
    });
  }
  return links;
}
