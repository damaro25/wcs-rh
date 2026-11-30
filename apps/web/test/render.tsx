import { MantineProvider } from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { SessionUser } from '@wcs-rh/shared';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import type { DataGateway } from '../src/api';
import { AuthProvider } from '../src/auth/AuthProvider';
import '../src/i18n';

export function fakeGateway(overrides: Partial<DataGateway> = {}): DataGateway {
  return {
    kind: 'web',
    login: vi.fn(),
    restoreSession: vi.fn().mockResolvedValue(null),
    logout: vi.fn().mockResolvedValue(undefined),
    changePassword: vi.fn(),
    get: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 }),
    post: vi.fn(),
    patch: vi.fn(),
    download: vi.fn().mockResolvedValue(undefined),
    upload: vi.fn(),
    onSessionExpired: () => () => undefined,
    ...overrides,
  };
}

export function sessionUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: '0190a000-0000-7000-8000-000000000001',
    login: 'drh',
    displayName: 'Mariama Diallo',
    role: 'HR_DIRECTOR',
    siteIds: [],
    employeeId: null,
    locale: 'fr',
    mustChangePassword: false,
    permissions: ['employee:read', 'site:read', 'user:read', 'audit:read'],
    ...overrides,
  };
}

export function renderWithProviders(ui: ReactElement, gateway: DataGateway, route = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MantineProvider>
      <Notifications />
      <QueryClientProvider client={queryClient}>
        <AuthProvider gateway={gateway}>
          <MemoryRouter
            initialEntries={[route]}
            future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
          >
            {ui}
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
}
