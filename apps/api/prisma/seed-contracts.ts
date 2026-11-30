import { createHash } from 'node:crypto';
import { faker } from '@faker-js/faker';
import { ContractType, Prisma, PrismaClient } from '@prisma/client';
import {
  DEFAULT_RULE_PARAMS,
  addDays,
  addMonths,
  newId,
  periodEnd,
  trialRuleFor,
} from '@wcs-rh/shared';
import { KeyRing, encryptBytes } from '../src/common/crypto/field-crypto';
import { buildDocx, templateFields } from '../src/contracts/docx';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Default templates. The HR department replaces them with its own Word files (CT-01). */
const PARTIES_FR = [
  'Entre {{company.name}}, ci-après « l’employeur »,',
  'et {{employee.civility}} {{employee.fullName}}, né(e) le {{employee.birthDate}}, de nationalité {{employee.nationality}}, pièce d’identité n° {{employee.idNumber}}, matricule {{employee.employeeNumber}}, ci-après « le salarié ».',
];
const TRIAL_FR =
  '{{#contract.trialMonths}}Article 2 – Période d’essai. Le contrat ne devient définitif qu’à l’issue d’une période d’essai de {{contract.trialMonths}}, qui se termine le {{contract.trialEndDate}}.{{/contract.trialMonths}}';
const SIGNATURES_FR = [
  'Fait à {{site.name}}, le {{today}}, en deux exemplaires.',
  'L’employeur                                        Le salarié (lu et approuvé)',
];

const TEMPLATES: {
  code: string;
  name: string;
  kind: 'CONTRACT' | 'AMENDMENT';
  contractType: ContractType | null;
  language: 'fr' | 'en';
  paragraphs: string[];
}[] = [
  {
    code: 'CDI',
    name: 'Contrat à durée indéterminée',
    kind: 'CONTRACT',
    contractType: 'CDI',
    language: 'fr',
    paragraphs: [
      '# CONTRAT DE TRAVAIL À DURÉE INDÉTERMINÉE',
      'Contrat n° {{contract.number}}',
      ...PARTIES_FR,
      'Article 1 – Engagement. Le salarié est engagé par {{contract.type}} à compter du {{contract.startDate}}, au poste de {{position.title}}, département {{department.name}}, site {{site.name}}.',
      TRIAL_FR,
      'Article 3 – Rémunération. Le salaire de base mensuel brut est de {{contract.salary}}.',
      'Article 4 – Dispositions générales. Le contrat est régi par le Code du travail de la République de Guinée et la convention collective applicable.',
      ...SIGNATURES_FR,
    ],
  },
  {
    code: 'CDD',
    name: 'Contrat à durée déterminée',
    kind: 'CONTRACT',
    contractType: 'CDD',
    language: 'fr',
    paragraphs: [
      '# CONTRAT DE TRAVAIL À DURÉE DÉTERMINÉE',
      'Contrat n° {{contract.number}}',
      ...PARTIES_FR,
      'Article 1 – Engagement. Le salarié est engagé par {{contract.type}} du {{contract.startDate}} au {{contract.endDate}}, soit {{contract.durationMonths}}, au poste de {{position.title}}, département {{department.name}}, site {{site.name}}.',
      TRIAL_FR,
      'Article 3 – Rémunération. Le salaire de base mensuel brut est de {{contract.salary}}.',
      'Article 4 – Fin du contrat. Le contrat prend fin de plein droit à la date prévue, sauf renouvellement par écrit.',
      ...SIGNATURES_FR,
    ],
  },
  {
    code: 'CDD',
    name: 'Fixed-term employment contract',
    kind: 'CONTRACT',
    contractType: 'CDD',
    language: 'en',
    paragraphs: [
      '# FIXED-TERM EMPLOYMENT CONTRACT',
      'Contract no. {{contract.number}}',
      'Between {{company.name}} (“the Employer”)',
      'and {{employee.civility}} {{employee.fullName}}, born on {{employee.birthDate}}, {{employee.nationality}} national, ID document no. {{employee.idNumber}}, employee no. {{employee.employeeNumber}} (“the Employee”).',
      'Article 1 – Employment. The Employee is hired under a {{contract.type}} from {{contract.startDate}} to {{contract.endDate}} ({{contract.durationMonths}}) as {{position.title}}, {{department.name}} department, {{site.name}} site.',
      '{{#contract.trialMonths}}Article 2 – Trial period. The contract becomes final after a trial period of {{contract.trialMonths}}, ending on {{contract.trialEndDate}}.{{/contract.trialMonths}}',
      'Article 3 – Remuneration. The monthly gross base salary is {{contract.salary}}.',
      'Article 4 – Governing law. This contract is governed by the Labour Code of the Republic of Guinea.',
      'Signed at {{site.name}} on {{today}}, in two copies.',
    ],
  },
  {
    code: 'JOUR',
    name: 'Contrat de travailleur journalier',
    kind: 'CONTRACT',
    contractType: 'DAILY',
    language: 'fr',
    paragraphs: [
      '# CONTRAT DE TRAVAIL JOURNALIER',
      'Contrat n° {{contract.number}}',
      ...PARTIES_FR,
      'Article 1 – Engagement. Le salarié est engagé par {{contract.type}} du {{contract.startDate}} au {{contract.endDate}}, au poste de {{position.title}}, site {{site.name}}.',
      'Article 2 – Rémunération. La rémunération de base est de {{contract.salary}}.',
      ...SIGNATURES_FR,
    ],
  },
  {
    code: 'AVENANT',
    name: 'Avenant au contrat de travail',
    kind: 'AMENDMENT',
    contractType: null,
    language: 'fr',
    paragraphs: [
      '# AVENANT N° {{amendment.number}}',
      'au contrat n° {{contract.number}} du {{contract.startDate}}',
      ...PARTIES_FR,
      'Article 1 – Objet. {{amendment.description}}',
      '{{#amendment.salary}}Article 2 – Rémunération. À compter du {{amendment.effectiveDate}}, le salaire de base mensuel brut est porté à {{amendment.salary}}.{{/amendment.salary}}',
      'Article 3 – Prise d’effet. Le présent avenant prend effet le {{amendment.effectiveDate}}. Les autres clauses du contrat restent inchangées.',
      ...SIGNATURES_FR,
    ],
  },
];

export interface SeedEmployee {
  id: string;
  population: 'PERMANENT' | 'FIXED_TERM' | 'DAILY';
  hireDate: Date;
  positionCategory: string;
  baseSalaryEnc: Uint8Array | null;
  salaryCurrency: 'GNF' | 'USD' | null;
  active: boolean;
}

function storedFile(
  ring: KeyRing,
  fileName: string,
  data: Buffer,
): Prisma.StoredFileCreateManyInput {
  return {
    id: newId(),
    fileName,
    mimeType: DOCX_MIME,
    size: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
    data: encryptBytes(ring, data),
  };
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Default published templates, then one signed contract per active employee matching their
 * population. CDD end dates are spread over the coming months so that deadlines show up.
 */
export async function seedContracts(
  prisma: PrismaClient,
  ring: KeyRing,
  employees: readonly SeedEmployee[],
  today: string,
): Promise<void> {
  for (const t of TEMPLATES) {
    const data = buildDocx(t.paragraphs);
    const file = storedFile(ring, `${t.code}_${t.language}.docx`, data);
    await prisma.storedFile.create({ data: file });
    const templateId = newId();
    await prisma.contractTemplate.create({
      data: {
        id: templateId,
        code: t.code,
        name: t.name,
        kind: t.kind,
        contractType: t.contractType,
        language: t.language,
        versions: {
          create: {
            id: newId(),
            version: 1,
            status: 'PUBLISHED',
            fileId: file.id!,
            fields: templateFields(data),
            publishedAt: new Date(),
          },
        },
      },
    });
  }

  const fixedTerm = await prisma.ruleSet.findFirst({
    where: { domain: 'FIXED_TERM_CONTRACT' },
    orderBy: { validFrom: 'desc' },
  });
  const trialRule = await prisma.ruleSet.findFirst({
    where: { domain: 'TRIAL_PERIOD' },
    orderBy: { validFrom: 'desc' },
  });
  const trialParams = DEFAULT_RULE_PARAMS.TRIAL_PERIOD;
  const contracts: Prisma.EmploymentContractCreateManyInput[] = [];
  const decisions: Prisma.ContractDecisionCreateManyInput[] = [];
  // Trials that ended more than two weeks ago were confirmed; later ones wait for a decision.
  const decidedBefore = addDays(today, -14);

  for (const e of employees.filter((x) => x.active)) {
    const hire = iso(e.hireDate);
    const common = {
      employeeId: e.id,
      status: 'SIGNED' as const,
      positionCategory: e.positionCategory,
      baseSalaryEnc: e.baseSalaryEnc ? Buffer.from(e.baseSalaryEnc) : null,
      salaryCurrency: e.salaryCurrency,
      signedAt: new Date(`${hire}T12:00:00Z`),
    };
    if (e.population === 'PERMANENT') {
      const months = trialRuleFor(trialParams, e.positionCategory).months;
      const trialEnd = periodEnd(hire, months);
      const id = newId();
      contracts.push({
        ...common,
        id,
        sequence: 1,
        type: 'CDI',
        kind: 'INITIAL',
        startDate: new Date(hire),
        trialMonths: months,
        trialEndDate: new Date(trialEnd),
        trialRuleId: trialRule?.id ?? null,
      });
      if (trialEnd < decidedBefore) {
        decisions.push({
          id: newId(),
          contractId: id,
          deadline: 'TRIAL_END',
          decision: 'CONFIRM',
          decidedAt: new Date(`${addDays(trialEnd, -3)}T09:00:00Z`),
        });
      }
      continue;
    }
    if (e.population === 'DAILY') {
      const end = addDays(today, faker.number.int({ min: -5, max: 90 }));
      contracts.push({
        ...common,
        id: newId(),
        sequence: 1,
        type: 'DAILY',
        kind: 'INITIAL',
        startDate: new Date(hire),
        endDate: new Date(end < hire ? addDays(hire, 30) : end),
      });
      continue;
    }
    // Fixed term: the current CDD ends between three weeks ago and five months ahead.
    let end = addDays(today, faker.number.int({ min: -20, max: 150 }));
    if (end <= hire) end = addMonths(hire, 6);
    const yearBefore = addDays(addMonths(end, -12), 1);
    const start = yearBefore > hire ? yearBefore : hire;
    const chained = start > hire && addMonths(hire, 24) > end;
    const recent = hire > addDays(today, -60);
    let sequence = 1;
    let previousId: string | null = null;
    if (chained) {
      previousId = newId();
      contracts.push({
        ...common,
        id: previousId,
        sequence: sequence++,
        type: 'CDD',
        kind: 'INITIAL',
        startDate: new Date(hire),
        endDate: new Date(addDays(start, -1)),
        fixedTermRuleId: fixedTerm?.id ?? null,
      });
    }
    contracts.push({
      ...common,
      id: newId(),
      sequence,
      type: 'CDD',
      kind: chained ? 'RENEWAL' : 'INITIAL',
      startDate: new Date(start),
      endDate: new Date(end),
      previousContractId: previousId,
      fixedTermRuleId: fixedTerm?.id ?? null,
      ...(recent
        ? {
            trialMonths: 1,
            trialEndDate: new Date(periodEnd(hire, 1)),
            trialRuleId: trialRule?.id ?? null,
          }
        : {}),
      signedAt: new Date(`${start}T12:00:00Z`),
    });
  }

  for (let i = 0; i < contracts.length; i += 500) {
    await prisma.employmentContract.createMany({ data: contracts.slice(i, i + 500) });
  }
  for (let i = 0; i < decisions.length; i += 500) {
    await prisma.contractDecision.createMany({ data: decisions.slice(i, i + 500) });
  }
}
