import { Alert } from '@mantine/core';
import type { Permission } from '@wcs-rh/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';

/** Hides a page from roles without the permission. The API enforces the same rule on its side. */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();
  const { t } = useTranslation();
  if (!can(permission)) return <Alert color="red">{t('errors.forbidden')}</Alert>;
  return <>{children}</>;
}
