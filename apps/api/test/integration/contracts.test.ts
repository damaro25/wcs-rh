import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildDocx, docxText } from '../../src/contracts/docx';
import { SEED, api, loginAs, prisma, startApp } from './helpers';

let app: NestFastifyApplication;
let db: PrismaClient;
let gotenberg: Server;
let pdfCalls = 0;
const tokens: Record<string, string> = {};
let mineDep: { id: string; positions: { id: string; category: string }[] };

const PDF = Buffer.from('%PDF-1.4\n% fake pdf for tests\n');
const today = new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

beforeAll(async () => {
  // Stand-in for Gotenberg: answers every conversion with a small PDF.
  gotenberg = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      pdfCalls += 1;
      const ok = req.url === '/forms/libreoffice/convert' && req.method === 'POST';
      res.writeHead(ok ? 200 : 404, { 'Content-Type': 'application/pdf' });
      res.end(ok ? PDF : undefined);
    });
  });
  await new Promise<void>((resolve) => gotenberg.listen(0, '127.0.0.1', resolve));
  process.env.GOTENBERG_URL = `http://127.0.0.1:${(gotenberg.address() as AddressInfo).port}`;

  app = await startApp();
  db = prisma();
  for (const login of ['drh', 'rh.mine', 'rh.port', 'manager.mine', 'auditeur'])
    tokens[login] = await loginAs(app, login);
  mineDep = (await db.department.findFirst({
    where: { siteId: SEED.siteIds.MINE, code: { not: 'DIR' } },
    select: { id: true, positions: { select: { id: true, category: true } } },
    orderBy: { code: 'asc' },
  }))!;
});
afterAll(async () => {
  delete process.env.GOTENBERG_URL;
  await db.$disconnect();
  await app.close();
  await new Promise((resolve) => gotenberg.close(resolve));
});

const auth = (login: string) => `Bearer ${tokens[login]}`;
const as = (login: string) => ({
  get: (url: string) => api(app).get(url).set('Authorization', auth(login)),
  post: (url: string, body: unknown = {}) =>
    api(app)
      .post(url)
      .set('Authorization', auth(login))
      .send(body as object),
  patch: (url: string, body: unknown) =>
    api(app)
      .patch(url)
      .set('Authorization', auth(login))
      .send(body as object),
  upload: (url: string, data: Buffer, fileName: string) =>
    api(app)
      .post(url)
      .set('Authorization', auth(login))
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', encodeURIComponent(fileName))
      .send(data),
});

let counter = 0;
/** A new employee without contract, hired today, on the mine site. */
async function newEmployee(category = 'WORKER'): Promise<string> {
  counter += 1;
  const position = mineDep.positions.find((p) => p.category === category) ?? mineDep.positions[0]!;
  const res = await as('rh.mine').post('/api/v1/employees', {
    employeeNumber: `CT${String(Date.now()).slice(-6)}${counter}`,
    lastName: 'Bangoura',
    firstNames: `Contrat ${counter}`,
    gender: 'M',
    birthDate: '1991-02-03',
    nationality: 'GN',
    population: 'FIXED_TERM',
    hireDate: plusDays(-400),
    siteId: SEED.siteIds.MINE,
    departmentId: mineDep.id,
    positionId: position.id,
    idNumber: `GN${String(Date.now()).slice(-9)}`,
    phone: '+224 620 11 22 33',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

async function templateId(code: string, language = 'fr'): Promise<string> {
  const res = await as('drh').get('/api/v1/contract-templates');
  return (res.body as { id: string; code: string; language: string }[]).find(
    (t) => t.code === code && t.language === language,
  )!.id;
}

const salary = { amount: 4_000_000, currency: 'GNF' };

describe('seeded contracts and templates', () => {
  it('publishes the default templates with their merge fields', async () => {
    const res = await as('auditeur').get('/api/v1/contract-templates');
    expect(res.status).toBe(200);
    const cdd = (
      res.body as { code: string; language: string; published: { fields: string[] } }[]
    ).find((t) => t.code === 'CDD' && t.language === 'fr')!;
    expect(cdd.published.fields).toContain('contract.endDate');
    expect(cdd.published.fields).toContain('contract.trialMonths');
  });

  it('gives every active employee a signed contract matching the population', async () => {
    // Seeded records only: other test files add employees without contracts.
    const seeded = { status: 'ACTIVE' as const, employeeNumber: { startsWith: 'WCS' } };
    const active = await db.employee.count({ where: seeded });
    const withContract = await db.employee.count({
      where: { ...seeded, contracts: { some: { status: 'SIGNED' } } },
    });
    expect(withContract).toBe(active);
    const mismatch = await db.employmentContract.count({
      where: { status: 'SIGNED', type: 'CDI', employee: { population: { not: 'PERMANENT' } } },
    });
    expect(mismatch).toBe(0);
  });

  it('lists upcoming and overdue deadlines within the caller scope', async () => {
    const all = await as('drh').get('/api/v1/contracts/deadlines?horizonDays=180');
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThan(0);
    expect(all.body.some((d: { kind: string }) => d.kind === 'CONTRACT_END')).toBe(true);
    const port = await as('rh.port').get('/api/v1/contracts/deadlines?horizonDays=180');
    expect(port.body.length).toBeGreaterThan(0);
    expect(
      port.body.every((d: { employee: { siteCode: string } }) => d.employee.siteCode === 'PORT'),
    ).toBe(true);
    const future = await as('drh').get(
      '/api/v1/contracts/deadlines?horizonDays=180&includeOverdue=false',
    );
    expect(future.body.every((d: { overdue: boolean }) => !d.overdue)).toBe(true);
  });
});

describe('contract life cycle (CT-02)', () => {
  it('drafts, generates Word and PDF, sends, and stores the signed copy', async () => {
    const employeeId = await newEmployee();
    const created = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDD',
      startDate: plusDays(-400),
      endDate: plusDays(-35),
      trialMonths: 1,
      baseSalary: salary,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ status: 'DRAFT', kind: 'INITIAL', type: 'CDD' });
    expect(created.body.number).toMatch(/-C01$/);
    expect(created.body.baseSalary).toEqual(salary);
    const id = created.body.id as string;

    const calls = pdfCalls;
    const generated = await as('rh.mine').post(`/api/v1/contracts/${id}/generate`, {
      templateId: await templateId('CDD'),
    });
    expect(generated.status, JSON.stringify(generated.body)).toBe(200);
    expect(generated.body.documents).toMatchObject({ docx: true, pdf: true, signed: null });
    expect(pdfCalls).toBe(calls + 1);

    const word = await as('rh.mine')
      .get(`/api/v1/contracts/${id}/documents/docx`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(word.status).toBe(200);
    const text = docxText(word.body as Buffer);
    expect(text).toContain('BANGOURA Contrat');
    expect(text).toContain('Période d’essai');
    expect(text).toMatch(/4\s000\s000/);
    expect(text).not.toContain('{{');

    const pdf = await as('rh.mine').get(`/api/v1/contracts/${id}/documents/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    expect((await as('rh.mine').post(`/api/v1/contracts/${id}/send`)).body.status).toBe(
      'SENT_FOR_SIGNATURE',
    );
    const signed = await as('rh.mine').upload(
      `/api/v1/contracts/${id}/signed`,
      PDF,
      'contrat signé.pdf',
    );
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    expect(signed.body.status).toBe('SIGNED');
    expect(signed.body.documents.signed).toBe('contrat signé.pdf');

    const stored = await db.storedFile.findMany({ select: { data: true } });
    expect(stored.every((f) => !Buffer.from(f.data).includes(Buffer.from('fake pdf')))).toBe(true);
    const audit = await db.auditLog.findMany({ where: { entityId: id }, select: { action: true } });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'contract.create',
        'contract.generate',
        'contract.send',
        'contract.sign',
      ]),
    );
  });

  it('refuses a file that is not a PDF or an image as signed copy', async () => {
    const employeeId = await newEmployee();
    const { body } = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDI',
      startDate: plusDays(-10),
      baseSalary: salary,
    });
    await as('rh.mine').post(`/api/v1/contracts/${body.id}/generate`, {
      templateId: await templateId('CDI'),
    });
    const res = await as('rh.mine').upload(
      `/api/v1/contracts/${body.id}/signed`,
      Buffer.from('MZ not a document'),
      'virus.exe',
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_FILE');
  });

  it('reports missing record data before generating', async () => {
    const employeeId = await newEmployee();
    await db.employee.update({ where: { id: employeeId }, data: { departmentId: null } });
    const { body } = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDI',
      startDate: plusDays(-5),
      baseSalary: salary,
    });
    const res = await as('rh.mine').post(`/api/v1/contracts/${body.id}/generate`, {
      templateId: await templateId('CDI'),
    });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'MISSING_FIELDS', fields: ['department.name'] });
  });

  it('refuses a template made for another contract type', async () => {
    const employeeId = await newEmployee();
    const { body } = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDI',
      startDate: plusDays(-5),
      baseSalary: salary,
    });
    const res = await as('rh.mine').post(`/api/v1/contracts/${body.id}/generate`, {
      templateId: await templateId('CDD'),
    });
    expect(res.body.code).toBe('TEMPLATE_MISMATCH');
  });

  it('refuses overlapping contracts and lets only the DRH cancel', async () => {
    const employeeId = await newEmployee();
    const first = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDD',
      startDate: plusDays(-30),
      endDate: plusDays(150),
      baseSalary: salary,
    });
    const overlap = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDD',
      startDate: plusDays(100),
      endDate: plusDays(200),
      baseSalary: salary,
    });
    expect(overlap.body.code).toBe('OVERLAP');
    const denied = await as('rh.mine').post(`/api/v1/contracts/${first.body.id}/cancel`, {
      reason: 'Erreur de saisie',
    });
    expect(denied.status).toBe(403);
    const cancelled = await as('drh').post(`/api/v1/contracts/${first.body.id}/cancel`, {
      reason: 'Erreur de saisie',
    });
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Erreur de saisie' });
  });

  it('hides salaries from managers and contracts outside the scope', async () => {
    const employeeId = await newEmployee();
    await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDI',
      startDate: plusDays(-5),
      baseSalary: salary,
    });
    const port = await as('rh.port').get(`/api/v1/contracts?employeeId=${employeeId}`);
    expect(port.status).toBe(404);
    const report = await db.employee.findFirstOrThrow({
      where: { managerId: SEED.managerEmployeeId, status: 'ACTIVE' },
      select: { id: true },
    });
    const manager = await as('manager.mine').get(`/api/v1/contracts?employeeId=${report.id}`);
    expect(manager.status).toBe(200);
    expect(manager.body.contracts.length).toBeGreaterThan(0);
    expect(manager.body.contracts[0]).not.toHaveProperty('baseSalary');
  });
});

describe('rules and exceptions (CT-03)', () => {
  it('refuses a second renewal for site HR and accepts it with a reason for the DRH', async () => {
    const employeeId = await newEmployee();
    const make = (login: string, start: number, end: number, extra = {}) =>
      as(login).post('/api/v1/contracts', {
        employeeId,
        type: 'CDD',
        startDate: plusDays(start),
        endDate: plusDays(end),
        baseSalary: salary,
        ...extra,
      });
    expect((await make('rh.mine', -400, -201)).status).toBe(201);
    const renewal = await make('rh.mine', -200, -1);
    expect(renewal.body.kind).toBe('RENEWAL');

    const refused = await make('rh.mine', 0, 100);
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'RULE_VIOLATION', canOverride: false });
    expect(refused.body.violations).toEqual([{ rule: 'maxRenewals', limit: 1, actual: 2 }]);

    const askReason = await make('drh', 0, 100);
    expect(askReason.body).toMatchObject({ code: 'RULE_VIOLATION', canOverride: true });

    const granted = await make('drh', 0, 100, {
      derogationReason: 'Projet de démarrage du port prolongé de trois mois',
    });
    expect(granted.status, JSON.stringify(granted.body)).toBe(201);
    expect(granted.body.derogation.reason).toContain('Projet');
    const chain = await as('drh').get(`/api/v1/contracts?employeeId=${employeeId}`);
    expect(chain.body.renewals).toMatchObject({ used: 2, max: 1, rulesValidated: false });
  });

  it('checks the trial period against the job category', async () => {
    const employeeId = await newEmployee('WORKER');
    const res = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type: 'CDI',
      startDate: plusDays(-5),
      trialMonths: 3,
      baseSalary: salary,
    });
    expect(res.body.violations).toEqual([{ rule: 'trialTooLong', limit: 1, actual: 3 }]);
  });

  it('versions rules by date and records the legal confirmation', async () => {
    const created = await as('drh').post('/api/v1/contract-rules', {
      domain: 'FIXED_TERM_CONTRACT',
      params: { maxTotalMonths: 24, maxRenewals: 2, alertDaysBeforeEnd: [45, 15] },
      validFrom: '2099-01-01',
      note: 'Projet de révision',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ legalStatus: 'PLACEHOLDER', current: false });
    const dup = await as('drh').post('/api/v1/contract-rules', {
      domain: 'FIXED_TERM_CONTRACT',
      params: { maxTotalMonths: 24, maxRenewals: 2, alertDaysBeforeEnd: [45] },
      validFrom: '2099-01-01',
    });
    expect(dup.status).toBe(409);
    const bad = await as('drh').post('/api/v1/contract-rules', {
      domain: 'TRIAL_PERIOD',
      params: { byCategory: {} },
      validFrom: '2099-02-01',
    });
    expect(bad.body.code).toBe('INVALID_PARAMS');
    const validated = await as('drh').post(`/api/v1/contract-rules/${created.body.id}/validate`);
    expect(validated.body.legalStatus).toBe('VALIDATED');
    const list = await as('rh.mine').get('/api/v1/contract-rules');
    const current = list.body.find(
      (r: { domain: string; current: boolean }) => r.domain === 'FIXED_TERM_CONTRACT' && r.current,
    );
    expect(current.validTo).toBe('2098-12-31');
    expect((await as('rh.mine').post('/api/v1/contract-rules', {})).status).toBe(403);
  });
});

describe('templates (CT-01)', () => {
  it('imports, previews and publishes a version, retiring the previous one', async () => {
    const created = await as('drh').post('/api/v1/contract-templates', {
      code: 'cdd-court',
      name: 'CDD de courte durée',
      kind: 'CONTRACT',
      contractType: 'CDD',
      language: 'fr',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.code).toBe('CDD-COURT');
    const id = created.body.id as string;
    const upload = (paragraphs: string[]) =>
      as('drh').upload(
        `/api/v1/contract-templates/${id}/versions`,
        buildDocx(paragraphs),
        'cdd court.docx',
      );

    const v1 = await upload([
      '# CDD',
      'Salarié : {{employee.fullName}}',
      'Fin : {{contract.endDate}}',
    ]);
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v1.body.versions[0]).toMatchObject({
      version: 1,
      status: 'DRAFT',
      fileName: 'cdd court.docx',
      fields: ['contract.endDate', 'employee.fullName'],
    });
    const preview = await as('rh.mine').get(
      `/api/v1/contract-templates/versions/${v1.body.versions[0].id}/preview?format=pdf`,
    );
    expect(preview.status).toBe(200);
    await as('drh').post(`/api/v1/contract-templates/versions/${v1.body.versions[0].id}/publish`);

    const typo = await upload(['{{employee.lastname}} {{amendment.salary}}']);
    expect(typo.body).toMatchObject({
      code: 'UNKNOWN_FIELDS',
      fields: ['amendment.salary', 'employee.lastname'],
    });
    const broken = await upload(['{{employee.fullName']);
    expect(broken.body.code).toBe('TEMPLATE_SYNTAX');
    const notWord = await as('drh').upload(
      `/api/v1/contract-templates/${id}/versions`,
      Buffer.from('%PDF-1.4'),
      'x.pdf',
    );
    expect(notWord.body.code).toBe('INVALID_FILE');

    const v2 = await upload(['# CDD v2', '{{employee.fullName}}']);
    const published = await as('drh').post(
      `/api/v1/contract-templates/versions/${v2.body.versions[0].id}/publish`,
    );
    expect(published.body.published.version).toBe(2);
    expect(published.body.versions.map((v: { status: string }) => v.status)).toEqual([
      'PUBLISHED',
      'RETIRED',
    ]);
    expect((await as('rh.mine').post('/api/v1/contract-templates', {})).status).toBe(403);
  });
});

describe('deadlines, decisions and amendments (CT-04, CT-05)', () => {
  async function signedContract(
    type: 'CDD' | 'CDI',
    start: number,
    end: number | null,
    trialMonths = 0,
  ) {
    const employeeId = await newEmployee();
    const created = await as('rh.mine').post('/api/v1/contracts', {
      employeeId,
      type,
      startDate: plusDays(start),
      ...(end !== null ? { endDate: plusDays(end) } : {}),
      trialMonths,
      baseSalary: salary,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    await as('rh.mine').post(`/api/v1/contracts/${id}/generate`, {
      templateId: await templateId(type),
    });
    const signed = await as('rh.mine').upload(`/api/v1/contracts/${id}/signed`, PDF, 'signe.pdf');
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    return { employeeId, id };
  }

  it('converts an ending CDD into a draft CDI and reports it', async () => {
    const { employeeId, id } = await signedContract('CDD', -300, 20);
    const deadlines = await as('rh.mine').get('/api/v1/contracts/deadlines?kind=CONTRACT_END');
    const mine = deadlines.body.find((d: { contractId: string }) => d.contractId === id);
    expect(mine).toMatchObject({ alert: true, overdue: false, renewals: { used: 0, max: 1 } });
    expect(mine.allowed).toEqual(['RENEW', 'CONVERT', 'NOT_RENEW']);

    const decided = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'CONVERT',
      note: 'Bon élément',
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const resultId = decided.body.decisions[0].resultContractId as string;
    const again = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'CONVERT',
    });
    expect(again.body.code).toBe('ALREADY_DECIDED');

    const chain = await as('rh.mine').get(`/api/v1/contracts?employeeId=${employeeId}`);
    const cdi = chain.body.contracts.find((c: { id: string }) => c.id === resultId);
    expect(cdi).toMatchObject({
      type: 'CDI',
      kind: 'CONVERSION',
      status: 'DRAFT',
      startDate: plusDays(21),
    });
    const after = await as('rh.mine').get('/api/v1/contracts/deadlines?kind=CONTRACT_END');
    expect(after.body.some((d: { contractId: string }) => d.contractId === id)).toBe(false);

    // Signing the CDI moves the record to the permanent population.
    await as('rh.mine').post(`/api/v1/contracts/${resultId}/generate`, {
      templateId: await templateId('CDI'),
    });
    await as('rh.mine').upload(`/api/v1/contracts/${resultId}/signed`, PDF, 'cdi.pdf');
    const employee = await db.employee.findUniqueOrThrow({ where: { id: employeeId } });
    expect(employee.population).toBe('PERMANENT');

    const report = await as('drh').get(
      `/api/v1/contracts/conversions?from=${plusDays(0)}&to=${plusDays(60)}`,
    );
    expect(
      report.body.find((r: { contractId: string }) => r.contractId === resultId),
    ).toMatchObject({
      fromType: 'CDD',
      status: 'SIGNED',
    });
    const xlsx = await as('drh')
      .get(`/api/v1/contracts/conversions/export?from=${plusDays(0)}&to=${plusDays(60)}&lang=en`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(xlsx.status, String(xlsx.body)).toBe(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.body as Buffer);
    const sheet = book.worksheets[0]!;
    expect(sheet.getRow(1).getCell(1).value).toBe('Employee no.');
    expect(sheet.rowCount).toBeGreaterThanOrEqual(2);
  });

  it('brings the deadline back when the renewal draft is cancelled', async () => {
    const { id } = await signedContract('CDD', -100, 10);
    const renew = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'RENEW',
      newEndDate: plusDays(190),
    });
    const draftId = renew.body.decisions[0].resultContractId as string;
    const list = () => as('rh.mine').get('/api/v1/contracts/deadlines?kind=CONTRACT_END');
    expect((await list()).body.some((d: { contractId: string }) => d.contractId === id)).toBe(
      false,
    );
    await as('drh').post(`/api/v1/contracts/${draftId}/cancel`, { reason: 'Changement de projet' });
    expect((await list()).body.some((d: { contractId: string }) => d.contractId === id)).toBe(true);
    const notRenew = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'NOT_RENEW',
    });
    expect(notRenew.status).toBe(400);
  });

  it('extends a trial once, as the rule allows', async () => {
    const { id } = await signedContract('CDI', -25, null, 1);
    const trial = await as('rh.mine').get('/api/v1/contracts/deadlines?kind=TRIAL_END');
    const mine = trial.body.find((d: { contractId: string }) => d.contractId === id);
    expect(mine.allowed).toEqual(['CONFIRM', 'EXTEND_TRIAL', 'END_TRIAL']);
    const before = (await as('rh.mine').get(`/api/v1/contracts/${id}`)).body.trialEndDate as string;
    const extended = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'EXTEND_TRIAL',
    });
    expect(extended.status, JSON.stringify(extended.body)).toBe(200);
    expect(extended.body.trialEndDate > before).toBe(true);
    const twice = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'EXTEND_TRIAL',
    });
    expect(twice.body.violations).toEqual([{ rule: 'trialAlreadyExtended', limit: 1, actual: 2 }]);
    const confirmed = await as('rh.mine').post(`/api/v1/contracts/${id}/decisions`, {
      decision: 'CONFIRM',
    });
    expect(confirmed.body.decisions.map((d: { decision: string }) => d.decision)).toEqual([
      'EXTEND_TRIAL',
      'CONFIRM',
    ]);
  });

  it('applies the salary of a signed amendment to the contract and the record', async () => {
    const { employeeId, id } = await signedContract('CDI', -60, null);
    const created = await as('rh.mine').post(`/api/v1/contracts/${id}/amendments`, {
      effectiveDate: plusDays(1),
      description: 'Revalorisation salariale annuelle',
      baseSalary: { amount: 4_500_000, currency: 'GNF' },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const amendmentId = created.body.amendments[0].id as string;
    const generated = await as('rh.mine').post(
      `/api/v1/contracts/amendments/${amendmentId}/generate`,
      {
        templateId: await templateId('AVENANT'),
      },
    );
    expect(generated.body.amendments[0].documents.docx).toBe(true);
    const signed = await as('rh.mine').upload(
      `/api/v1/contracts/amendments/${amendmentId}/signed`,
      PDF,
      'avenant.pdf',
    );
    expect(signed.body.amendments[0].status).toBe('SIGNED');
    expect(signed.body.baseSalary).toEqual({ amount: 4_500_000, currency: 'GNF' });
    const record = await as('rh.mine').get(`/api/v1/employees/${employeeId}`);
    expect(record.body.baseSalary).toEqual({ amount: 4_500_000, currency: 'GNF' });
  });
});
