import { Alert } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../api';

export function ErrorAlert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const key = error instanceof ApiError ? error.messageKey : 'errors.unexpected';
  const minutes =
    error instanceof ApiError ? (error.details.minutes as number | undefined) : undefined;
  return (
    <Alert color="red" role="alert">
      {t(key, { minutes, defaultValue: t('errors.unexpected') })}
    </Alert>
  );
}
