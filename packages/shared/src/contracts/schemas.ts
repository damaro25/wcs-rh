import { z } from 'zod';
import {
  CONTRACT_TYPES,
  type ContractType,
  isoDateSchema,
  moneySchema,
} from '../employees/schemas';

// ---------------------------------------------------------------------------
// Contracts (stories CT-02, CT-04, CT-05)
// ---------------------------------------------------------------------------

/** SIGNED means a signed copy is attached. An ended contract stays SIGNED: its end date says it ended. */
export const CONTRACT_STATUSES = ['DRAFT', 'SENT_FOR_SIGNATURE', 'SIGNED', 'CANCELLED'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

/** INITIAL: first contract; RENEWAL: same type, continues a CDD; CONVERSION: CDD or daily worker moved to CDI. */
export const CONTRACT_KINDS = ['INITIAL', 'RENEWAL', 'CONVERSION'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];

/** Upper bound of a trial period typed by hand, whatever the rules say (they are checked separately). */
const MAX_TRIAL_MONTHS = 12;

export const contractTermsSchema = z.object({
  type: z.enum(CONTRACT_TYPES),
  startDate: isoDateSchema,
  /** Required for a CDD, forbidden for a CDI. */
  endDate: isoDateSchema.nullable().optional(),
  /** Trial period in months; 0 or absent means none. */
  trialMonths: z.number().min(0).max(MAX_TRIAL_MONTHS).optional(),
  baseSalary: moneySchema,
  /** Required when the terms break a rule and the person may override it (CT-03). */
  derogationReason: z.string().trim().min(10).max(1000).optional(),
});

function checkTerms(
  v: { type?: ContractType; startDate?: string; endDate?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (v.type === 'CDD' && !v.endDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endDate'],
      message: 'contracts.errors.endDateRequired',
    });
  }
  if (v.type === 'CDI' && v.endDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endDate'],
      message: 'contracts.errors.endDateForbidden',
    });
  }
  if (v.startDate && v.endDate && v.endDate < v.startDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endDate'],
      message: 'contracts.errors.endBeforeStart',
    });
  }
}

export const createContractRequestSchema = contractTermsSchema
  .extend({ employeeId: z.string().uuid() })
  .superRefine(checkTerms);
export type CreateContractRequest = z.infer<typeof createContractRequestSchema>;

/** Only a draft can be edited; the version read before editing guards against concurrent changes. */
export const updateContractRequestSchema = contractTermsSchema
  .partial()
  .extend({ rowVersion: z.string().regex(/^\d+$/) })
  .superRefine(checkTerms);
export type UpdateContractRequest = z.infer<typeof updateContractRequestSchema>;

export const generateContractRequestSchema = z.object({
  templateId: z.string().uuid(),
});
export type GenerateContractRequest = z.infer<typeof generateContractRequestSchema>;

export const cancelContractRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export interface ContractDocuments {
  docx: boolean;
  pdf: boolean;
  /** File name of the signed copy, when attached. */
  signed: string | null;
}

export interface ContractView {
  id: string;
  number: string;
  employeeId: string;
  type: ContractType;
  kind: ContractKind;
  status: ContractStatus;
  startDate: string;
  endDate: string | null;
  trialEndDate: string | null;
  trialMonths: number | null;
  /** Only present when the caller may read salaries. */
  baseSalary?: { amount: number; currency: 'GNF' | 'USD' } | null;
  previousContractId: string | null;
  template: { id: string; name: string; version: number } | null;
  documents: ContractDocuments;
  derogation: { reason: string; by: string | null; at: string } | null;
  cancelReason: string | null;
  sentAt: string | null;
  signedAt: string | null;
  createdAt: string;
  createdBy: string | null;
  amendments: AmendmentView[];
  decisions: DeadlineDecisionView[];
  rowVersion: string;
}

/** Contract history of one employee with the renewal counter compared to the rules in force (CT-05). */
export interface ContractChainView {
  contracts: ContractView[];
  renewals: {
    used: number;
    max: number;
    totalMonths: number;
    maxTotalMonths: number;
    /** False while legal counsel has not confirmed the rule values. */
    rulesValidated: boolean;
  } | null;
}

// ---------------------------------------------------------------------------
// Amendments
// ---------------------------------------------------------------------------

export const createAmendmentRequestSchema = z.object({
  effectiveDate: isoDateSchema,
  description: z.string().trim().min(5).max(2000),
  /** New base salary, applied to the contract and the record once the amendment is signed. */
  baseSalary: moneySchema.optional(),
});
export type CreateAmendmentRequest = z.infer<typeof createAmendmentRequestSchema>;

export interface AmendmentView {
  id: string;
  number: string;
  effectiveDate: string;
  description: string;
  baseSalary?: { amount: number; currency: 'GNF' | 'USD' } | null;
  status: ContractStatus;
  template: { id: string; name: string; version: number } | null;
  documents: ContractDocuments;
  createdAt: string;
  createdBy: string | null;
}

// ---------------------------------------------------------------------------
// Deadlines and decisions (CT-04)
// ---------------------------------------------------------------------------

export const DEADLINE_KINDS = ['TRIAL_END', 'CONTRACT_END'] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];

export const TRIAL_DECISIONS = ['CONFIRM', 'EXTEND_TRIAL', 'END_TRIAL'] as const;
export const END_DECISIONS = ['RENEW', 'CONVERT', 'NOT_RENEW'] as const;
export const DECISIONS = [...TRIAL_DECISIONS, ...END_DECISIONS] as const;
export type Decision = (typeof DECISIONS)[number];

export const decisionRequestSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('CONFIRM'), note: z.string().trim().max(1000).optional() }),
  z.object({ decision: z.literal('EXTEND_TRIAL'), note: z.string().trim().max(1000).optional() }),
  z.object({ decision: z.literal('END_TRIAL'), note: z.string().trim().min(3).max(1000) }),
  z.object({
    decision: z.literal('RENEW'),
    newEndDate: isoDateSchema,
    note: z.string().trim().max(1000).optional(),
    derogationReason: z.string().trim().min(10).max(1000).optional(),
  }),
  z.object({
    decision: z.literal('CONVERT'),
    note: z.string().trim().max(1000).optional(),
  }),
  z.object({ decision: z.literal('NOT_RENEW'), note: z.string().trim().min(3).max(1000) }),
]);
export type DecisionRequest = z.infer<typeof decisionRequestSchema>;

export interface DeadlineDecisionView {
  id: string;
  deadline: DeadlineKind;
  decision: Decision;
  note: string | null;
  decidedAt: string;
  decidedBy: string | null;
  /** Draft contract created by a renewal or a conversion. */
  resultContractId: string | null;
}

export const deadlinesQuerySchema = z.object({
  siteId: z.string().uuid().optional(),
  kind: z.enum(DEADLINE_KINDS).optional(),
  /** Days ahead to look at; the alert delays of the rules decide what is highlighted. */
  horizonDays: z.coerce.number().int().min(1).max(365).default(90),
  /** Include deadlines already passed without a decision. */
  includeOverdue: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});
export type DeadlinesQuery = z.infer<typeof deadlinesQuerySchema>;

export interface DeadlineView {
  contractId: string;
  contractNumber: string;
  contractType: ContractType;
  employee: { id: string; employeeNumber: string; name: string; siteCode: string };
  kind: DeadlineKind;
  dueDate: string;
  /** Negative once the date has passed. */
  daysLeft: number;
  /** Inside one of the alert delays of the rules (J-15, J-30, J-60 by default). */
  alert: boolean;
  overdue: boolean;
  /** Renewals already used compared to the rule, for CDD ends. */
  renewals: { used: number; max: number } | null;
  /** Decisions allowed for this deadline. */
  allowed: Decision[];
}

export const conversionsQuerySchema = z.object({
  from: isoDateSchema,
  to: isoDateSchema,
  siteId: z.string().uuid().optional(),
  lang: z.string().optional(),
});
export type ConversionsQuery = z.infer<typeof conversionsQuerySchema>;

export interface ConversionView {
  contractId: string;
  contractNumber: string;
  employee: { id: string; employeeNumber: string; name: string };
  siteCode: string;
  fromType: ContractType;
  startDate: string;
  status: ContractStatus;
}

// ---------------------------------------------------------------------------
// Templates (CT-01)
// ---------------------------------------------------------------------------

export const TEMPLATE_KINDS = ['CONTRACT', 'AMENDMENT'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export const TEMPLATE_LANGUAGES = ['fr', 'en'] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];
export const TEMPLATE_VERSION_STATUSES = ['DRAFT', 'PUBLISHED', 'RETIRED'] as const;
export type TemplateVersionStatus = (typeof TEMPLATE_VERSION_STATUSES)[number];

/** Largest Word file accepted for a template or a signed copy, in bytes. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export const createTemplateRequestSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(30)
      .regex(/^[A-Z0-9_-]+$/, { message: 'contracts.errors.codeFormat' }),
    name: z.string().trim().min(3).max(150),
    kind: z.enum(TEMPLATE_KINDS),
    /** Contract type the template is for; null for an amendment usable with any contract. */
    contractType: z.enum(CONTRACT_TYPES).nullable(),
    language: z.enum(TEMPLATE_LANGUAGES),
  })
  .refine((v) => v.kind === 'AMENDMENT' || v.contractType !== null, {
    path: ['contractType'],
    message: 'errors.required',
  });
export type CreateTemplateRequest = z.infer<typeof createTemplateRequestSchema>;

export interface TemplateVersionView {
  id: string;
  version: number;
  status: TemplateVersionStatus;
  fileName: string;
  fields: string[];
  createdAt: string;
  createdBy: string | null;
  publishedAt: string | null;
}

export interface TemplateView {
  id: string;
  code: string;
  name: string;
  kind: TemplateKind;
  contractType: ContractType | null;
  language: TemplateLanguage;
  /** Version used for new documents, if one is published. */
  published: TemplateVersionView | null;
  versions: TemplateVersionView[];
}

// ---------------------------------------------------------------------------
// Rule sets (CT-03)
// ---------------------------------------------------------------------------

export const CONTRACT_RULE_DOMAINS = ['FIXED_TERM_CONTRACT', 'TRIAL_PERIOD'] as const;
export type ContractRuleDomain = (typeof CONTRACT_RULE_DOMAINS)[number];

export const createRuleSetRequestSchema = z.object({
  domain: z.enum(CONTRACT_RULE_DOMAINS),
  /** Checked against the schema of the domain by the server. */
  params: z.record(z.string(), z.unknown()),
  validFrom: isoDateSchema,
  note: z.string().trim().max(1000).optional(),
});
export type CreateRuleSetRequest = z.infer<typeof createRuleSetRequestSchema>;

export interface RuleSetView {
  id: string;
  domain: string;
  params: Record<string, unknown>;
  validFrom: string;
  validTo: string | null;
  legalStatus: 'PLACEHOLDER' | 'VALIDATED';
  note: string | null;
  createdAt: string;
  approvedBy: string | null;
  /** The version applied to contracts starting today. */
  current: boolean;
}

/** One rule a contract breaks, with the values compared (CT-03). */
export interface RuleViolation {
  rule:
    | 'maxRenewals'
    | 'maxTotalMonths'
    | 'trialTooLong'
    | 'trialNotRenewable'
    | 'trialAlreadyExtended';
  limit: number;
  actual: number;
}
