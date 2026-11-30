import { Alert, Anchor, Button, List, Stack, Text } from '@mantine/core';
import type { DuplicateCandidate } from '@wcs-rh/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

/** Shown when the server finds records that look like the same person (DE-01 criterion 3). */
export function DuplicateWarning(props: {
  candidates: DuplicateCandidate[];
  onConfirm?: () => void;
  confirming?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Alert color="orange" title={t('employees.duplicatesTitle')} role="alert">
      <Stack gap="xs">
        <Text size="sm">{t('employees.duplicatesHelp')}</Text>
        <List size="sm">
          {props.candidates.map((c) => (
            <List.Item key={c.id}>
              <Anchor component={Link} to={`/employees/${c.id}`} target="_blank">
                {c.employeeNumber} · {c.name}
              </Anchor>{' '}
              ({c.siteCode}) :{' '}
              {c.matches.map((m) => t(`employees.duplicateMatches.${m}`)).join(', ')}
            </List.Item>
          ))}
        </List>
        {props.onConfirm && (
          <Button
            variant="outline"
            color="orange"
            onClick={props.onConfirm}
            loading={props.confirming}
            w="fit-content"
          >
            {t('employees.createAnyway')}
          </Button>
        )}
      </Stack>
    </Alert>
  );
}
