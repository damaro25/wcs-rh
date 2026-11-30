/**
 * Realistic, entirely fictitious seed data for development, demos and tests.
 * Run: pnpm db:seed   (SEED_EMPLOYEES=800 by default)
 * Refuses to run when NODE_ENV=production.
 */
import { faker } from '@faker-js/faker';
import { Gender, Population, Prisma, PrismaClient, Role } from '@prisma/client';
import { DEFAULT_RULE_PARAMS, RULE_DOMAINS, newId } from '@wcs-rh/shared';
import * as argon2 from 'argon2';
import { ARGON2_OPTIONS } from '../src/auth/password.service';
import { blindIndex, encryptField, parseKeyRing } from '../src/common/crypto/field-crypto';
import { seedContracts } from './seed-contracts';

/** Shared demo password, documented in the README. Never valid in production (seed refuses to run there). */
export const DEMO_PASSWORD = 'Simandou-2026';

const SITES = [
  { code: 'CKY', name: 'Siège Conakry', offlineEnabled: false },
  { code: 'MINE', name: 'Mine', offlineEnabled: true },
  { code: 'RAIL', name: 'Base ferroviaire', offlineEnabled: true },
  { code: 'PORT', name: 'Port', offlineEnabled: true },
  { code: 'CAMP', name: 'Camp de base', offlineEnabled: true },
] as const;

const DEPARTMENTS = [
  {
    code: 'PROD',
    name: 'Production',
    positions: [
      ['OPR', 'Opérateur', 'WORKER'],
      ['CDE', "Conducteur d'engins", 'WORKER'],
      ['CHE', "Chef d'équipe", 'SUPERVISOR'],
    ],
  },
  {
    code: 'MAINT',
    name: 'Maintenance',
    positions: [
      ['MEC', 'Mécanicien', 'WORKER'],
      ['ELE', 'Électricien', 'WORKER'],
      ['SUP', 'Superviseur maintenance', 'SUPERVISOR'],
    ],
  },
  {
    code: 'HSE',
    name: 'HSE',
    positions: [
      ['AHS', 'Animateur HSE', 'WORKER'],
      ['RHS', 'Responsable HSE', 'MANAGER'],
    ],
  },
  {
    code: 'LOG',
    name: 'Logistique',
    positions: [
      ['MAG', 'Magasinier', 'WORKER'],
      ['CHF', 'Chauffeur', 'WORKER'],
    ],
  },
  {
    code: 'RH',
    name: 'Ressources humaines',
    positions: [
      ['ARH', 'Assistant RH', 'WORKER'],
      ['GRH', 'Gestionnaire RH', 'SUPERVISOR'],
    ],
  },
  { code: 'DIR', name: 'Direction de site', positions: [['DS', 'Directeur de site', 'MANAGER']] },
] as const;

const GN_LAST = [
  'Camara',
  'Diallo',
  'Bah',
  'Barry',
  'Sylla',
  'Condé',
  'Keïta',
  'Touré',
  'Soumah',
  'Kouyaté',
  'Kourouma',
  'Sow',
  'Cissé',
  'Traoré',
  'Bangoura',
  'Fofana',
  'Doumbouya',
  'Kaba',
  'Haba',
  'Loua',
];
const GN_FIRST_M = [
  'Mamadou',
  'Alpha',
  'Ibrahima',
  'Ousmane',
  'Sékou',
  'Lansana',
  'Moussa',
  'Abdoulaye',
  'Thierno',
  'Mohamed',
  'Facinet',
  'Aboubacar',
  'Laby',
];
const GN_FIRST_F = [
  'Mariama',
  'Fatoumata',
  'Aïssatou',
  'Kadiatou',
  'Hawa',
  'Fanta',
  'Mamadama',
  'Djénabou',
  'Saran',
  'Nènè',
];
const CN_LAST = ['Wang', 'Li', 'Zhang', 'Liu', 'Chen', 'Yang', 'Zhao', 'Huang', 'Zhou', 'Wu'];
const CN_FIRST = ['Lei', 'Wei', 'Jun', 'Hao', 'Min', 'Jing', 'Yan', 'Qiang', 'Fang', 'Tao'];
const EXPAT_NAT = ['FR', 'AU', 'ZA', 'SN', 'CI', 'GB', 'CA'];

export interface SeedOptions {
  employees: number;
  /** Faker seed, so that every run produces the same data. */
  randomSeed?: number;
}

export interface SeedResult {
  siteIds: Record<(typeof SITES)[number]['code'], string>;
  users: Record<string, { id: string; login: string; role: Role; employeeId: string | null }>;
  managerEmployeeId: string;
}

export async function seed(prisma: PrismaClient, options: SeedOptions): Promise<SeedResult> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to seed a production database');
  faker.seed(options.randomSeed ?? 2026);
  const keyRing = parseKeyRing(requiredEnv('DATA_ENCRYPTION_KEYS'));
  const hmacKey = requiredEnv('DATA_HMAC_KEY');

  // Sites, departments, positions
  const siteIds = {} as SeedResult['siteIds'];
  const departmentsBySite = new Map<
    string,
    { id: string; code: string; positions: { id: string; category: string }[] }[]
  >();
  for (const site of SITES) {
    const siteId = newId();
    siteIds[site.code] = siteId;
    await prisma.site.create({ data: { id: siteId, ...site } });
    const deps = [];
    for (const dep of DEPARTMENTS) {
      const depId = newId();
      await prisma.department.create({
        data: { id: depId, siteId, code: dep.code, name: dep.name },
      });
      const positions = dep.positions.map(([code, title, category]) => ({
        id: newId(),
        departmentId: depId,
        code,
        title,
        category,
      }));
      await prisma.position.createMany({ data: positions });
      deps.push({
        id: depId,
        code: dep.code,
        positions: positions.map((p) => ({ id: p.id, category: p.category })),
      });
    }
    departmentsBySite.set(siteId, deps);
  }

  // Employees: one site director per site, one supervisor per department, then staff reporting to them.
  const rows: Prisma.EmployeeCreateManyInput[] = [];
  let counter = 1;
  const nextNumber = (): string => `WCS${String(counter++).padStart(6, '0')}`;
  const siteList = Object.values(siteIds);
  const directors = new Map<string, string>();
  const supervisors = new Map<string, string>();

  const makeEmployee = (
    siteId: string,
    depId: string,
    positionId: string,
    managerId: string | null,
  ): string => {
    const nationalityRoll = faker.number.float();
    const nationality =
      nationalityRoll < 0.78
        ? 'GN'
        : nationalityRoll < 0.93
          ? 'CN'
          : faker.helpers.arrayElement(EXPAT_NAT);
    const gender: Gender = faker.number.float() < 0.82 ? 'M' : 'F';
    const [lastName, firstNames] =
      nationality === 'GN'
        ? [
            faker.helpers.arrayElement(GN_LAST),
            faker.helpers.arrayElement(gender === 'M' ? GN_FIRST_M : GN_FIRST_F),
          ]
        : nationality === 'CN'
          ? [faker.helpers.arrayElement(CN_LAST), faker.helpers.arrayElement(CN_FIRST)]
          : [faker.person.lastName(), faker.person.firstName(gender === 'M' ? 'male' : 'female')];
    const population: Population =
      nationality === 'GN'
        ? faker.helpers.weightedArrayElement([
            { weight: 55, value: 'PERMANENT' },
            { weight: 30, value: 'FIXED_TERM' },
            { weight: 15, value: 'DAILY' },
          ])
        : 'FIXED_TERM';
    const currency = nationality === 'GN' ? 'GNF' : 'USD';
    const salary =
      currency === 'GNF'
        ? faker.number.int({ min: 2_500_000, max: 25_000_000 })
        : faker.number.int({ min: 2_500, max: 12_000 });
    const idNumber =
      nationality === 'GN'
        ? `GN${faker.string.numeric(9)}`
        : `${nationality}${faker.string.alphanumeric({ length: 8, casing: 'upper' })}`;
    const birthDate = faker.date.birthdate({ min: 20, max: 60, mode: 'age' });
    const hireDate = faker.date.between({ from: '2019-01-01', to: '2026-10-31' });
    const id = newId();
    rows.push({
      id,
      employeeNumber: nextNumber(),
      lastName: lastName.toUpperCase(),
      firstNames,
      gender,
      birthDate,
      nationality,
      population,
      hireDate,
      siteId,
      departmentId: depId,
      positionId,
      managerId,
      phone:
        nationality === 'GN'
          ? `+224 6${faker.string.numeric(2)} ${faker.string.numeric(2)} ${faker.string.numeric(2)} ${faker.string.numeric(2)}`
          : null,
      email: null,
      idNumberEnc: encryptField(keyRing, idNumber),
      idNumberHmac: blindIndex(hmacKey, idNumber),
      baseSalaryEnc: encryptField(keyRing, String(salary)),
      salaryCurrency: currency,
      customFields: {},
    });
    return id;
  };

  for (const siteId of siteList) {
    const deps = departmentsBySite.get(siteId)!;
    const dir = deps.find((d) => d.code === 'DIR')!;
    directors.set(siteId, makeEmployee(siteId, dir.id, dir.positions[0]!.id, null));
    for (const dep of deps.filter((d) => d.code !== 'DIR')) {
      const lead = dep.positions.find((p) => p.category !== 'WORKER') ?? dep.positions[0]!;
      supervisors.set(dep.id, makeEmployee(siteId, dep.id, lead.id, directors.get(siteId)!));
    }
  }
  const staffCount = Math.max(0, options.employees - rows.length);
  for (let i = 0; i < staffCount; i += 1) {
    // Operational sites carry most of the workforce.
    const siteId = faker.helpers.weightedArrayElement([
      { weight: 8, value: siteIds.CKY },
      { weight: 45, value: siteIds.MINE },
      { weight: 20, value: siteIds.RAIL },
      { weight: 17, value: siteIds.PORT },
      { weight: 10, value: siteIds.CAMP },
    ]);
    const dep = faker.helpers.arrayElement(
      departmentsBySite.get(siteId)!.filter((d) => d.code !== 'DIR'),
    );
    const workerPositions = dep.positions.filter((p) => p.category === 'WORKER');
    makeEmployee(
      siteId,
      dep.id,
      faker.helpers.arrayElement(workerPositions.length ? workerPositions : dep.positions).id,
      supervisors.get(dep.id)!,
    );
  }
  // Insert managers before their reports (rows are already in that order).
  for (let i = 0; i < rows.length; i += 500) {
    await prisma.employee.createMany({ data: rows.slice(i, i + 500) });
  }
  // Every history starts with the hiring event (story DE-04).
  const movements = rows.map((r) => ({
    id: newId(),
    employeeId: r.id,
    type: 'HIRE' as const,
    effectiveDate: r.hireDate,
    changes: {
      siteId: r.siteId,
      departmentId: r.departmentId,
      positionId: r.positionId,
      population: r.population,
      managerId: r.managerId,
      status: 'ACTIVE',
    },
  }));
  for (let i = 0; i < movements.length; i += 500) {
    await prisma.employeeMovement.createMany({ data: movements.slice(i, i + 500) });
  }
  // A few exits so that status filters have data.
  const leavers = rows.slice(-Math.min(10, staffCount));
  const exitDate = new Date(Date.UTC(2026, 9, 31));
  await prisma.employee.updateMany({
    where: { id: { in: leavers.map((r) => r.id) } },
    data: { status: 'EXITED', exitDate, exitReason: 'Fin de contrat' },
  });
  await prisma.employeeMovement.createMany({
    data: leavers.map((r) => ({
      id: newId(),
      employeeId: r.id,
      type: 'EXIT' as const,
      effectiveDate: exitDate > (r.hireDate as Date) ? exitDate : (r.hireDate as Date),
      reason: 'Fin de contrat',
      changes: { status: 'EXITED' },
    })),
  });

  // Demo accounts, one per role.
  const passwordHash = await argon2.hash(DEMO_PASSWORD, ARGON2_OPTIONS);
  const mineSupervisorDep = departmentsBySite.get(siteIds.MINE)!.find((d) => d.code === 'PROD')!;
  const managerEmployeeId = supervisors.get(mineSupervisorDep.id)!;
  const managerTeamMember = rows.find((r) => r.managerId === managerEmployeeId)!.id;
  const accounts: {
    key: string;
    login: string;
    displayName: string;
    role: Role;
    sites: string[];
    employeeId: string | null;
    locale: 'fr' | 'en' | 'zh';
  }[] = [
    {
      key: 'admin',
      login: 'admin',
      displayName: 'Administrateur SI',
      role: 'SUPER_ADMIN',
      sites: [],
      employeeId: null,
      locale: 'fr',
    },
    {
      key: 'drh',
      login: 'drh',
      displayName: 'Direction RH',
      role: 'HR_DIRECTOR',
      sites: [],
      employeeId: null,
      locale: 'fr',
    },
    {
      key: 'rhMine',
      login: 'rh.mine',
      displayName: 'RH Mine',
      role: 'SITE_HR',
      sites: [siteIds.MINE],
      employeeId: null,
      locale: 'fr',
    },
    {
      key: 'rhPort',
      login: 'rh.port',
      displayName: 'RH Port',
      role: 'SITE_HR',
      sites: [siteIds.PORT],
      employeeId: null,
      locale: 'fr',
    },
    {
      key: 'manager',
      login: 'manager.mine',
      displayName: 'Chef d’équipe Production Mine',
      role: 'MANAGER',
      sites: [],
      employeeId: managerEmployeeId,
      locale: 'zh',
    },
    {
      key: 'employee',
      login: 'employe.mine',
      displayName: 'Employé Mine',
      role: 'EMPLOYEE',
      sites: [],
      employeeId: managerTeamMember,
      locale: 'fr',
    },
    {
      key: 'auditor',
      login: 'auditeur',
      displayName: 'Auditeur interne',
      role: 'AUDITOR',
      sites: [],
      employeeId: null,
      locale: 'en',
    },
  ];
  const users: SeedResult['users'] = {};
  for (const a of accounts) {
    const id = newId();
    await prisma.userAccount.create({
      data: {
        id,
        login: a.login,
        displayName: a.displayName,
        role: a.role,
        employeeId: a.employeeId,
        locale: a.locale,
        passwordHash,
        mustChangePassword: false,
        siteScopes: { create: a.sites.map((siteId) => ({ siteId })) },
      },
    });
    users[a.key] = { id, login: a.login, role: a.role, employeeId: a.employeeId };
  }

  // Placeholder legal rules (to be validated by WCS legal counsel, questions Q9, Q10, Q13, Q21, Q30).
  for (const domain of RULE_DOMAINS) {
    await prisma.ruleSet.create({
      data: {
        id: newId(),
        domain,
        params: DEFAULT_RULE_PARAMS[domain] as Prisma.InputJsonValue,
        validFrom: new Date('2026-01-01'),
        legalStatus: 'PLACEHOLDER',
        note: 'Valeur par défaut du cadrage, à valider par le juriste WCS',
      },
    });
  }

  // Contract templates and one signed contract per active employee (module 2).
  const categoryOf = new Map(
    [...departmentsBySite.values()]
      .flat()
      .flatMap((d) => d.positions.map((p) => [p.id, p.category])),
  );
  const leaverIds = new Set(leavers.map((r) => r.id));
  await seedContracts(
    prisma,
    keyRing,
    rows.map((r) => ({
      id: r.id!,
      population: r.population,
      hireDate: r.hireDate as Date,
      positionCategory: (r.positionId && categoryOf.get(r.positionId)) || 'WORKER',
      baseSalaryEnc: (r.baseSalaryEnc as Uint8Array | null) ?? null,
      salaryCurrency: r.salaryCurrency ?? null,
      active: !leaverIds.has(r.id!),
    })),
    new Date().toISOString().slice(0, 10),
  );

  return { siteIds, users, managerEmployeeId };
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required to seed (see .env.example)`);
  return value;
}

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.site.count();
    if (existing > 0) {
      console.warn(
        'Database already contains data: seed skipped. Use "pnpm db:reset" for a clean start.',
      );
      return;
    }
    const employees = Number(process.env.SEED_EMPLOYEES ?? 800);
    const result = await seed(prisma, { employees });
    console.warn(
      `Seed done: ${employees} employees, ${Object.keys(result.users).length} demo accounts (password: ${DEMO_PASSWORD}).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main().catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
