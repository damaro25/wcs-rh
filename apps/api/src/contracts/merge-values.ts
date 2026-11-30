import {
  type ContractType,
  type Currency,
  type MergeField,
  type TemplateLanguage,
  durationMonths,
  formatDate,
  formatMoney,
} from '@wcs-rh/shared';

/** Data a document is made from, already decrypted. */
export interface MergeSource {
  companyName: string;
  today: string;
  employee: {
    employeeNumber: string;
    gender: 'F' | 'M';
    lastName: string;
    firstNames: string;
    birthDate: string;
    nationality: string;
    idNumber: string | null;
    phone: string | null;
  };
  siteName: string;
  departmentName: string | null;
  position: { title: string; category: string } | null;
  contract: {
    number: string;
    type: ContractType;
    startDate: string;
    endDate: string | null;
    trialMonths: number | null;
    trialEndDate: string | null;
    salary: { amount: number; currency: Currency } | null;
  };
  amendment?: {
    number: string;
    effectiveDate: string;
    description: string;
    salary: { amount: number; currency: Currency } | null;
  };
}

const TYPE_LABELS: Record<TemplateLanguage, Record<ContractType, string>> = {
  fr: {
    CDI: 'contrat à durée indéterminée (CDI)',
    CDD: 'contrat à durée déterminée (CDD)',
    DAILY: 'contrat de travail journalier',
  },
  en: {
    CDI: 'permanent employment contract',
    CDD: 'fixed-term employment contract',
    DAILY: 'daily employment contract',
  },
};

const CIVILITY: Record<TemplateLanguage, Record<'F' | 'M', string>> = {
  fr: { F: 'Madame', M: 'Monsieur' },
  en: { F: 'Ms', M: 'Mr' },
};

function countryName(code: string, language: TemplateLanguage): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function months(value: number, language: TemplateLanguage): string {
  const n = Number.isInteger(value) ? String(value) : value.toFixed(1).replace('.', ',');
  if (language === 'en') return `${n.replace(',', '.')} month${value === 1 ? '' : 's'}`;
  return `${n} mois`;
}

/** Text of every merge field, in the language of the template. Missing data is null. */
export function mergeValues(
  src: MergeSource,
  language: TemplateLanguage,
): Record<MergeField, string | null> {
  const e = src.employee;
  const c = src.contract;
  const money = (s: { amount: number; currency: Currency } | null) =>
    s ? formatMoney(s.amount, s.currency, language) : null;
  return {
    'company.name': src.companyName,
    today: formatDate(src.today),
    'employee.employeeNumber': e.employeeNumber,
    'employee.civility': CIVILITY[language][e.gender],
    'employee.lastName': e.lastName.toUpperCase(),
    'employee.firstNames': e.firstNames,
    'employee.fullName': `${e.lastName.toUpperCase()} ${e.firstNames}`,
    'employee.birthDate': formatDate(e.birthDate),
    'employee.nationality': countryName(e.nationality, language),
    'employee.idNumber': e.idNumber,
    'employee.phone': e.phone,
    'site.name': src.siteName,
    'department.name': src.departmentName,
    'position.title': src.position?.title ?? null,
    'position.category': src.position?.category ?? null,
    'contract.number': c.number,
    'contract.type': TYPE_LABELS[language][c.type],
    'contract.startDate': formatDate(c.startDate),
    'contract.endDate': c.endDate ? formatDate(c.endDate) : null,
    'contract.durationMonths': c.endDate
      ? months(durationMonths(c.startDate, c.endDate), language)
      : null,
    'contract.trialMonths': c.trialMonths ? months(c.trialMonths, language) : null,
    'contract.trialEndDate': c.trialEndDate ? formatDate(c.trialEndDate) : null,
    'contract.salary': money(c.salary),
    'contract.currency': c.salary?.currency ?? null,
    'amendment.number': src.amendment?.number ?? null,
    'amendment.effectiveDate': src.amendment ? formatDate(src.amendment.effectiveDate) : null,
    'amendment.description': src.amendment?.description ?? null,
    'amendment.salary': src.amendment ? money(src.amendment.salary) : null,
  };
}

/** Fictitious employee used to preview a template before publishing it (CT-01). */
export function sampleSource(companyName: string, today: string): MergeSource {
  return {
    companyName,
    today,
    employee: {
      employeeNumber: 'WCS-9999',
      gender: 'F',
      lastName: 'Exemple',
      firstNames: 'Fatoumata Binta',
      birthDate: '1992-04-15',
      nationality: 'GN',
      idNumber: 'GN-0000000',
      phone: '+224 620 00 00 00',
    },
    siteName: 'Site exemple',
    departmentName: 'Maintenance',
    position: { title: 'Mécanicienne', category: 'WORKER' },
    contract: {
      number: 'WCS-9999-C01',
      type: 'CDD',
      startDate: today,
      endDate: addYear(today),
      trialMonths: 1,
      trialEndDate: today,
      salary: { amount: 5_000_000, currency: 'GNF' },
    },
    amendment: {
      number: 'WCS-9999-C01-A1',
      effectiveDate: today,
      description: 'Exemple de modification du contrat.',
      salary: { amount: 5_500_000, currency: 'GNF' },
    },
  };
}

function addYear(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${Number(y) + 1}-${m}-${d === '29' && m === '02' ? '28' : d}`;
}

export function contractNumber(employeeNumber: string, sequence: number): string {
  return `${employeeNumber}-C${String(sequence).padStart(2, '0')}`;
}

export function amendmentNumber(contractNo: string, sequence: number): string {
  return `${contractNo}-A${sequence}`;
}
