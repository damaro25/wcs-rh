import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type {
  ContractChainView,
  ContractView,
  DeadlineView,
  EmployeeDetail,
  TemplateView,
} from '@wcs-rh/shared';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { ApiError, type DataGateway } from '../src/api';
import { fakeGateway, renderWithProviders, sessionUser } from './render';

const EMPLOYEE_ID = '0190a000-0000-7000-8000-0000000000e1';
const CONTRACT_ID = '0190a000-0000-7000-8000-0000000000c1';
const TEMPLATE_ID = '0190a000-0000-7000-8000-0000000000f1';

const employee: EmployeeDetail = {
  id: EMPLOYEE_ID,
  employeeNumber: 'WCS-0001',
  lastName: 'Camara',
  firstNames: 'Aïssatou',
  nationality: 'GN',
  population: 'FIXED_TERM',
  status: 'ACTIVE',
  hireDate: '2025-03-01',
  site: { id: 's1', code: 'MINE', name: 'Mine' },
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
  baseSalary: { amount: 4_000_000, currency: 'GNF' },
  rowVersion: '42',
  updatedAt: '2026-11-30T10:00:00.000Z',
};

function contract(overrides: Partial<ContractView> = {}): ContractView {
  return {
    id: CONTRACT_ID,
    number: 'WCS-0001-C01',
    employeeId: EMPLOYEE_ID,
    type: 'CDD',
    kind: 'INITIAL',
    status: 'DRAFT',
    startDate: '2025-03-01',
    endDate: '2026-02-28',
    trialEndDate: null,
    trialMonths: null,
    baseSalary: { amount: 4_000_000, currency: 'GNF' },
    previousContractId: null,
    template: null,
    documents: { docx: false, pdf: false, signed: null },
    derogation: null,
    cancelReason: null,
    sentAt: null,
    signedAt: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    createdBy: 'Mariama Diallo',
    amendments: [],
    decisions: [],
    rowVersion: '7',
    ...overrides,
  };
}

const template: TemplateView = {
  id: TEMPLATE_ID,
  code: 'CDD',
  name: 'Contrat à durée déterminée',
  kind: 'CONTRACT',
  contractType: 'CDD',
  language: 'fr',
  published: {
    id: 'v1',
    version: 1,
    status: 'PUBLISHED',
    fileName: 'CDD_fr.docx',
    fields: ['employee.fullName'],
    createdAt: '2026-11-01T00:00:00.000Z',
    createdBy: null,
    publishedAt: '2026-11-01T00:00:00.000Z',
  },
  versions: [],
};

const HR = sessionUser({
  role: 'SITE_HR',
  permissions: [
    'employee:read',
    'employee:update',
    'contract:read',
    'contract:write',
    'template:read',
    'site:read',
  ],
});

function routedGet(routes: Record<string, unknown>): DataGateway['get'] {
  const get = (path: string) =>
    Promise.resolve(path in routes ? routes[path] : { items: [], total: 0, page: 1, pageSize: 25 });
  return vi.fn(get) as unknown as DataGateway['get'];
}

function chain(
  contracts: ContractView[],
  renewals: ContractChainView['renewals'] = null,
): ContractChainView {
  return { contracts, renewals };
}

describe('Contracts card on the employee record', () => {
  it('shows the renewal counter and generates the document with the published template', async () => {
    const post = vi
      .fn()
      .mockResolvedValue(contract({ documents: { docx: true, pdf: true, signed: null } }));
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({
        [`/employees/${EMPLOYEE_ID}`]: employee,
        [`/employees/${EMPLOYEE_ID}/movements`]: [],
        '/contracts': chain([contract()], {
          used: 1,
          max: 1,
          totalMonths: 18,
          maxTotalMonths: 24,
          rulesValidated: false,
        }),
        '/contract-templates': [template],
      }),
      post,
    });
    renderWithProviders(<App />, gateway, `/employees/${EMPLOYEE_ID}`);
    expect(await screen.findByText('WCS-0001-C01')).toBeInTheDocument();
    expect(screen.getByText(/Renouvellements : 1 \/ 1/)).toBeInTheDocument();
    expect(screen.getByText('Règles provisoires, à valider par le juriste')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Générer le document' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByDisplayValue(/Contrat à durée déterminée/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Générer le document' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/contracts/${CONTRACT_ID}/generate`, {
        templateId: TEMPLATE_ID,
      }),
    );
  });

  it('sends the signed copy as soon as the file is chosen', async () => {
    const upload = vi.fn().mockResolvedValue(contract({ status: 'SIGNED' }));
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({
        [`/employees/${EMPLOYEE_ID}`]: employee,
        [`/employees/${EMPLOYEE_ID}/movements`]: [],
        '/contracts': chain([
          contract({
            status: 'SENT_FOR_SIGNATURE',
            documents: { docx: true, pdf: false, signed: null },
          }),
        ]),
      }),
      upload,
    });
    const { container } = renderWithProviders(<App />, gateway, `/employees/${EMPLOYEE_ID}`);
    expect(
      await screen.findByRole('button', { name: 'Joindre la copie signée' }),
    ).toBeInTheDocument();
    const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File(['%PDF-1.4'], 'scan.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(upload).toHaveBeenCalledWith(`/contracts/${CONTRACT_ID}/signed`, file),
    );
    expect(await screen.findByText(/Copie signée enregistrée/)).toBeInTheDocument();
  });

  it('asks for the reason of an exception when the DRH breaks a rule', async () => {
    const post = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError(422, 'RULE_VIOLATION', 'contracts.errors.ruleViolationOverride', {
          violations: [{ rule: 'maxRenewals', limit: 1, actual: 2 }],
          canOverride: true,
        }),
      )
      .mockResolvedValueOnce(contract());
    const gateway = fakeGateway({
      restoreSession: vi
        .fn()
        .mockResolvedValue(
          sessionUser({ permissions: [...HR.permissions, 'contract.rule:override'] }),
        ),
      get: routedGet({
        [`/employees/${EMPLOYEE_ID}`]: employee,
        [`/employees/${EMPLOYEE_ID}/movements`]: [],
        '/contracts': chain([]),
      }),
      post,
    });
    renderWithProviders(<App />, gateway, `/employees/${EMPLOYEE_ID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Nouveau contrat' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Fin/), { target: { value: '2027-06-30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(
      await within(dialog).findByText('Renouvellements : 2 pour 1 autorisé(s).'),
    ).toBeInTheDocument();
    const reason = within(dialog).getByLabelText(/Motif de la dérogation/);
    fireEvent.change(reason, { target: { value: 'Prolongation du chantier du port' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1]![1]).toMatchObject({
      type: 'CDD',
      endDate: '2027-06-30',
      derogationReason: 'Prolongation du chantier du port',
      baseSalary: { amount: 4_000_000, currency: 'GNF' },
    });
  });

  it('names the missing record data when a document cannot be generated', async () => {
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({
        [`/employees/${EMPLOYEE_ID}`]: employee,
        [`/employees/${EMPLOYEE_ID}/movements`]: [],
        '/contracts': chain([contract()]),
        '/contract-templates': [template],
      }),
      post: vi.fn().mockRejectedValue(
        new ApiError(422, 'MISSING_FIELDS', 'contracts.errors.missingFields', {
          fields: ['employee.idNumber', 'department.name'],
        }),
      ),
    });
    renderWithProviders(<App />, gateway, `/employees/${EMPLOYEE_ID}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Générer le document' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByDisplayValue(/Contrat à durée déterminée/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Générer le document' }));
    expect(
      await within(dialog).findByText(/N° de pièce d’identité, Département\. Complétez le dossier/),
    ).toBeInTheDocument();
  });
});

describe('Deadlines page', () => {
  const trial: DeadlineView = {
    contractId: CONTRACT_ID,
    contractNumber: 'WCS-0001-C01',
    contractType: 'CDI',
    employee: {
      id: EMPLOYEE_ID,
      employeeNumber: 'WCS-0001',
      name: 'CAMARA Aïssatou',
      siteCode: 'MINE',
    },
    kind: 'TRIAL_END',
    dueDate: '2026-12-05',
    daysLeft: 5,
    alert: true,
    overdue: false,
    renewals: null,
    allowed: ['CONFIRM', 'EXTEND_TRIAL', 'END_TRIAL'],
  };
  const end: DeadlineView = {
    ...trial,
    contractId: '0190a000-0000-7000-8000-0000000000c2',
    contractNumber: 'WCS-0002-C02',
    contractType: 'CDD',
    employee: { id: 'e2', employeeNumber: 'WCS-0002', name: 'SOUMAH Ibrahima', siteCode: 'PORT' },
    kind: 'CONTRACT_END',
    dueDate: '2026-11-20',
    daysLeft: -10,
    overdue: true,
    renewals: { used: 1, max: 1 },
    allowed: ['RENEW', 'CONVERT', 'NOT_RENEW'],
  };

  it('flags overdue items and requires a comment to end a contract', async () => {
    const post = vi.fn().mockResolvedValue(contract());
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/contracts/deadlines': [trial, end], '/sites': [] }),
      post,
    });
    renderWithProviders(<App />, gateway, '/deadlines');
    expect(await screen.findByText('Dépassée de 10 j')).toBeInTheDocument();
    expect(screen.getByText('Dans 5 j')).toBeInTheDocument();
    expect(screen.getByText('1 / 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ne pas renouveler' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ne pas renouveler' }));
    expect(await within(dialog).findByText('Champ obligatoire.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Commentaire/), {
      target: { value: 'Fin du projet' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ne pas renouveler' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/contracts/${end.contractId}/decisions`, {
        decision: 'NOT_RENEW',
        note: 'Fin du projet',
      }),
    );
  });

  it('confirms several trial periods at once', async () => {
    const post = vi.fn().mockResolvedValue(contract());
    const gateway = fakeGateway({
      restoreSession: vi.fn().mockResolvedValue(HR),
      get: routedGet({ '/contracts/deadlines': [trial, end], '/sites': [] }),
      post,
    });
    renderWithProviders(<App />, gateway, '/deadlines');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'CAMARA Aïssatou' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer les essais sélectionnés (1)' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(`/contracts/${CONTRACT_ID}/decisions`, {
        decision: 'CONFIRM',
      }),
    );
    expect(
      await screen.findByText('1 décision(s) enregistrée(s), 0 en échec.'),
    ).toBeInTheDocument();
  });
});

describe('Templates page', () => {
  it('imports a Word file as a new version', async () => {
    const upload = vi.fn().mockResolvedValue(template);
    const gateway = fakeGateway({
      restoreSession: vi
        .fn()
        .mockResolvedValue(sessionUser({ permissions: ['template:read', 'template:manage'] })),
      get: routedGet({ '/contract-templates': [template] }),
      upload,
    });
    const { container } = renderWithProviders(<App />, gateway, '/contract-templates');
    expect(await screen.findByText('Contrat à durée déterminée')).toBeInTheDocument();
    const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File(['PK'], 'cdd.docx');
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(upload).toHaveBeenCalledWith(`/contract-templates/${TEMPLATE_ID}/versions`, file),
    );
  });
});
