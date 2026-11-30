import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { EmployeeDetail, EmployeeMovementView, SyncConflictView } from '@wcs-rh/shared';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiError, type DataGateway } from '../src/api';
import { fakeGateway, renderWithProviders, sessionUser } from './render';

const SITE = {
  id: '0190a000-0000-7000-8000-0000000000a1',
  code: 'KAL',
  name: 'Kalia',
  offlineEnabled: true,
};
const SITE_B = {
  id: '0190a000-0000-7000-8000-0000000000a2',
  code: 'CNK',
  name: 'Conakry',
  offlineEnabled: false,
};
const EMPLOYEE_ID = '0190a000-0000-7000-8000-0000000000e1';

const employee: EmployeeDetail = {
  id: EMPLOYEE_ID,
  employeeNumber: 'WCS-0001',
  lastName: 'Camara',
  firstNames: 'Aïssatou',
  nationality: 'GN',
  population: 'PERMANENT',
  status: 'ACTIVE',
  hireDate: '2024-03-01',
  site: { id: SITE.id, code: SITE.code, name: SITE.name },
  department: { id: 'd1', name: 'Maintenance' },
  position: { id: 'p1', title: 'Mécanicien' },
  birthDate: '1990-05-12',
  gender: 'F',
  phone: null,
  email: null,
  managerId: null,
  manager: null,
  exitDate: null,
  exitReason: null,
  rowVersion: '42',
  updatedAt: '2026-11-30T10:00:00.000Z',
};

const movements: EmployeeMovementView[] = [
  {
    id: 'm2',
    type: 'ASSIGNMENT',
    effectiveDate: '2026-06-01',
    reason: 'Réorganisation',
    changes: { siteId: SITE_B.id },
    labels: { [SITE_B.id]: 'CNK · Conakry' },
    createdAt: '2026-06-01T08:00:00.000Z',
    createdBy: 'Mariama Diallo',
    offline: true,
  },
  {
    id: 'm1',
    type: 'HIRE',
    effectiveDate: '2024-03-01',
    reason: null,
    changes: {},
    labels: {},
    createdAt: '2024-03-01T08:00:00.000Z',
    createdBy: null,
    offline: false,
  },
];

const HR = sessionUser({
  permissions: [
    'employee:read',
    'employee:create',
    'employee:update',
    'employee:export',
    'site:read',
    'referential:read',
    'sync.conflict:read',
    'sync.conflict:resolve',
  ],
});

function routedGet(routes: Record<string, unknown>): DataGateway['get'] {
  const empty = { items: [], total: 0, page: 1, pageSize: 25 };
  const get = (path: string) => Promise.resolve(path in routes ? routes[path] : empty);
  return vi.fn(get) as unknown as DataGateway['get'];
}

describe('Employee record screens', () => {
  it('shows the record and its history, flagging offline entries', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({
        [`/employees/${EMPLOYEE_ID}`]: employee,
        [`/employees/${EMPLOYEE_ID}/movements`]: movements,
        '/sites': [SITE, SITE_B],
      }),
    });
    renderWithProviders(<App />, gateway, `/employees/${EMPLOYEE_ID}`);
    expect(await screen.findByText('Maintenance')).toBeInTheDocument();
    expect(await screen.findByText('Réorganisation', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('saisi hors ligne')).toBeInTheDocument();
    expect(screen.getAllByText('CNK · Conakry', { exact: false }).length).toBeGreaterThan(0);
  });

  it('checks required fields before calling the server', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/sites': [SITE] }),
    });
    renderWithProviders(<App />, gateway, '/employees/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Créer' }));
    await waitFor(() =>
      expect(screen.getAllByText('Champ obligatoire.').length).toBeGreaterThanOrEqual(8),
    );
    expect(gateway.post).not.toHaveBeenCalled();
  });

  it('blocks the create page for roles without the permission', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(sessionUser({ permissions: ['employee:read'] })),
    });
    renderWithProviders(<App />, gateway, '/employees/new');
    expect(await screen.findByText("Vous n'avez pas accès à cette page.")).toBeInTheDocument();
  });

  it('exports the filtered list to Excel', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/sites': [SITE] }),
    });
    renderWithProviders(<App />, gateway, '/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'Exporter (Excel)' }));
    await waitFor(() => expect(gateway.download).toHaveBeenCalled());
    const [path, query, fileName] = vi.mocked(gateway.download).mock.calls[0]!;
    expect(path).toBe('/employees/export');
    expect(query).toMatchObject({ lang: 'fr' });
    expect(fileName).toMatch(/^employes_\d{4}-\d{2}-\d{2}\.xlsx$/);
  });
});

describe('Sync conflicts screen', () => {
  const conflict: SyncConflictView = {
    id: '0190a000-0000-7000-8000-0000000000c1',
    entity: 'employee',
    rowId: EMPLOYEE_ID,
    rowLabel: 'WCS-0001 · CAMARA Aïssatou',
    field: 'siteId',
    localValue: SITE_B.id,
    baseValue: SITE.id,
    serverValue: SITE.id,
    meta: { effectiveDate: '2026-11-20', reason: 'Mutation' },
    status: 'OPEN',
    detectedAt: '2026-11-30T09:00:00.000Z',
    submittedBy: 'Agent Kalia',
  };

  it('shows both values with readable labels and applies the offline entry', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/sync/conflicts': [conflict], '/sites': [SITE, SITE_B] }),
      post: vi.fn().mockResolvedValue({ ...conflict, status: 'APPLIED_LOCAL' }),
    });
    renderWithProviders(<App />, gateway, '/conflicts');
    const card = await screen.findByTestId('conflict-card');
    expect(within(card).getByText('WCS-0001 · CAMARA Aïssatou')).toBeInTheDocument();
    await within(card).findByText('CNK · Conakry');
    expect(within(card).getByText('KAL · Kalia')).toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Appliquer la saisie hors ligne' }));
    await waitFor(() =>
      expect(gateway.post).toHaveBeenCalledWith(`/sync/conflicts/${conflict.id}/resolve`, {
        choice: 'local',
      }),
    );
  });

  it('says so when nothing is pending', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/sync/conflicts': [], '/sites': [SITE] }),
    });
    renderWithProviders(<App />, gateway, '/conflicts');
    expect(await screen.findByText('Aucun conflit en attente.')).toBeInTheDocument();
  });

  it('shows the server message when a conflict was already handled', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/sync/conflicts': [conflict], '/sites': [SITE, SITE_B] }),
      post: vi
        .fn()
        .mockRejectedValue(new ApiError(409, 'ALREADY_RESOLVED', 'sync.errors.alreadyResolved')),
    });
    renderWithProviders(<App />, gateway, '/conflicts');
    fireEvent.click(await screen.findByRole('button', { name: 'Garder la valeur actuelle' }));
    expect(await screen.findByText('Ce conflit a déjà été traité.')).toBeInTheDocument();
  });
});
