import { Button, Center, Paper, PasswordInput, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { changePasswordRequestSchema } from '@wcs-rh/shared';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { ErrorAlert } from '../components/ErrorAlert';

export function ChangePasswordPage() {
  const { t } = useTranslation();
  const { changePassword, logout } = useAuth();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [confirm, setConfirm] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldError(null);
    if (newPassword !== confirm) {
      setFieldError(t('auth.passwordsDiffer'));
      return;
    }
    const parsed = changePasswordRequestSchema.safeParse({ currentPassword, newPassword });
    if (!parsed.success) {
      setFieldError(t(parsed.error.issues[0]?.message ?? 'errors.validation'));
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(parsed.data);
      notifications.show({ color: 'teal', message: t('auth.passwordChanged') });
    } catch (e) {
      setError(e);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder shadow="sm" p="xl" w={440} maw="100%" component="form" onSubmit={onSubmit}>
        <Stack>
          <Title order={2}>{t('auth.mustChangeTitle')}</Title>
          <Text c="dimmed">{t('auth.mustChangeHelp')}</Text>
          <ErrorAlert error={error} />
          <PasswordInput
            label={t('auth.currentPassword')}
            value={currentPassword}
            onChange={(e) => setCurrent(e.currentTarget.value)}
            autoComplete="current-password"
            required
          />
          <PasswordInput
            label={t('auth.newPassword')}
            description={`${t('auth.passwordRules.tooShort')} ${t('auth.passwordRules.needsLetter')} ${t('auth.passwordRules.needsDigit')}`}
            value={newPassword}
            onChange={(e) => setNew(e.currentTarget.value)}
            autoComplete="new-password"
            required
          />
          <PasswordInput
            label={t('auth.confirmPassword')}
            value={confirm}
            onChange={(e) => setConfirm(e.currentTarget.value)}
            autoComplete="new-password"
            error={fieldError}
            required
          />
          <Button type="submit" loading={submitting}>
            {t('common.save')}
          </Button>
          <Button variant="subtle" color="gray" onClick={() => void logout()}>
            {t('common.logout')}
          </Button>
        </Stack>
      </Paper>
    </Center>
  );
}
