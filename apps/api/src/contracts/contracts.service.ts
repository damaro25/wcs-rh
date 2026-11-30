import { Injectable, Logger } from '@nestjs/common';
import {
  ContractAmendment,
  ContractDecision,
  ContractKind,
  ContractType,
  EmploymentContract,
  Population,
  Prisma,
} from '@prisma/client';
import {
  type AmendmentView,
  type ChainContract,
  type ContractChainView,
  type ContractView,
  type CreateAmendmentRequest,
  type CreateContractRequest,
  type Currency,
  type DecisionRequest,
  type DeadlineDecisionView,
  type RuleViolation,
  type TemplateLanguage,
  type UpdateContractRequest,
  TRIAL_DECISIONS,
  addDays,
  can,
  checkFixedTermContract,
  checkTrialPeriod,
  durationMonths,
  newId,
  periodEnd,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { CryptoService } from '../common/crypto/crypto.service';
import { AppConfig } from '../config/app-config.service';
import { toIsoDate } from '../employees/employee-history';
import { actorOf } from '../employees/employees.service';
import { DOCX_MIME, FileStore, PDF_MIME, StoredFileContent } from '../files/file-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../rbac/scope.service';
import { ContractErrors } from './contract-errors';
import { renderDocx } from './docx';
import { MergeSource, amendmentNumber, contractNumber, mergeValues } from './merge-values';
import { PdfConverter } from './pdf-converter.service';
import { RulesService } from './rules.service';
import { TemplatesService } from './templates.service';
import { MIME_OF, UploadedFile, checkUpload } from './uploaded-file';

type Tx = Prisma.TransactionClient;
type Money = { amount: number; currency: Currency };
type ContractRow = EmploymentContract & {
  amendments: ContractAmendment[];
  decisions: ContractDecision[];
};

export type DocumentKind = 'docx' | 'pdf' | 'signed';

/** Contract type → population of the employee record once the contract is signed. */
const POPULATION_OF: Record<ContractType, Population> = {
  CDI: 'PERMANENT',
  CDD: 'FIXED_TERM',
  DAILY: 'DAILY',
};

interface DraftTerms {
  employeeId: string;
  type: ContractType;
  startDate: string;
  endDate: string | null;
  trialMonths: number;
  baseSalary: Money | null;
  derogationReason?: string;
  /** Imposed by a deadline decision; otherwise deduced from the previous contract. */
  kind?: ContractKind;
}

interface RuleCheck {
  violations: RuleViolation[];
  fixedTermRuleId: string | null;
  trialRuleId: string | null;
}

/** Employment contracts, amendments and deadline decisions (CT-02, CT-03, CT-04, CT-05). */
@Injectable()
export class ContractsService {
  private readonly logger = new Logger(ContractsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly crypto: CryptoService,
    private readonly files: FileStore,
    private readonly rules: RulesService,
    private readonly templates: TemplatesService,
    private readonly pdf: PdfConverter,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
  ) {}

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** Every contract of an employee, oldest first, with the renewal counter (CT-05). */
  async chain(user: AuthUser, employeeId: string): Promise<ContractChainView> {
    await this.scope.assertEmployeeInScope(user, employeeId);
    const rows = await this.prisma.employmentContract.findMany({
      where: { employeeId },
      include: contractInclude,
      orderBy: { sequence: 'asc' },
    });
    const employee = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: { employeeNumber: true },
    });
    const views = await this.views(user, rows, employee.employeeNumber);
    return { contracts: views, renewals: await this.renewalCounter(rows) };
  }

  async get(user: AuthUser, id: string): Promise<ContractView> {
    const row = await this.prisma.employmentContract.findUnique({
      where: { id },
      include: { ...contractInclude, employee: { select: { employeeNumber: true } } },
    });
    if (!row) throw ContractErrors.notFound();
    await this.scope.assertEmployeeInScope(user, row.employeeId);
    const [view] = await this.views(user, [row], row.employee.employeeNumber);
    return view!;
  }

  async document(user: AuthUser, id: string, kind: DocumentKind): Promise<StoredFileContent> {
    const row = await this.loadInScope(user, id);
    const fileId =
      kind === 'docx' ? row.docxFileId : kind === 'pdf' ? row.pdfFileId : row.signedFileId;
    if (!fileId) throw ContractErrors.noDocument();
    return this.files.read(fileId);
  }

  async amendmentDocument(
    user: AuthUser,
    amendmentId: string,
    kind: DocumentKind,
  ): Promise<StoredFileContent> {
    const amendment = await this.loadAmendmentInScope(user, amendmentId);
    const fileId =
      kind === 'docx'
        ? amendment.docxFileId
        : kind === 'pdf'
          ? amendment.pdfFileId
          : amendment.signedFileId;
    if (!fileId) throw ContractErrors.noDocument();
    return this.files.read(fileId);
  }

  // -------------------------------------------------------------------------
  // Drafts
  // -------------------------------------------------------------------------

  async create(user: AuthUser, input: CreateContractRequest): Promise<ContractView> {
    await this.scope.assertEmployeeInScope(user, input.employeeId);
    const id = await this.prisma.$transaction((tx) =>
      this.createDraft(tx, user, {
        employeeId: input.employeeId,
        type: input.type,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
        trialMonths: input.trialMonths ?? 0,
        baseSalary: input.baseSalary,
        derogationReason: input.derogationReason,
      }),
    );
    return this.get(user, id);
  }

  /** Changes the terms of a draft. Documents already generated are dropped: they no longer match. */
  async update(user: AuthUser, id: string, input: UpdateContractRequest): Promise<ContractView> {
    const row = await this.loadInScope(user, id);
    if (row.status !== 'DRAFT') throw ContractErrors.wrongStatus(row.status);
    if (String(row.rowVersion) !== input.rowVersion) throw ContractErrors.versionConflict();

    const type = input.type ?? row.type;
    const startDate = input.startDate ?? toIsoDate(row.startDate);
    const endDate =
      input.endDate !== undefined ? input.endDate : row.endDate ? toIsoDate(row.endDate) : null;
    if (type === 'CDD' && !endDate) throw ContractErrors.invalidParams(['endDate']);
    if (type === 'CDI' && endDate) throw ContractErrors.invalidParams(['endDate']);
    if (endDate && endDate < startDate) throw ContractErrors.invalidParams(['endDate']);
    const trialMonths = input.trialMonths ?? (row.trialMonths ? Number(row.trialMonths) : 0);

    await this.prisma.$transaction(async (tx) => {
      const employee = await this.employeeForContract(tx, row.employeeId, startDate);
      const others = await this.liveContracts(tx, row.employeeId, row.id);
      assertNoOverlap(others, startDate, endDate);
      const check = await this.checkRules(tx, {
        type,
        kind: row.kind,
        startDate,
        endDate,
        trialMonths,
        category: employee.category,
        others,
      });
      const derogation = this.derogation(user, check.violations, input.derogationReason);
      const result = await tx.employmentContract.updateMany({
        where: { id, rowVersion: row.rowVersion },
        data: {
          type,
          startDate: new Date(startDate),
          endDate: endDate ? new Date(endDate) : null,
          trialMonths: trialMonths > 0 ? trialMonths : null,
          trialEndDate: trialMonths > 0 ? new Date(periodEnd(startDate, trialMonths)) : null,
          positionCategory: employee.category,
          ...(input.baseSalary
            ? {
                baseSalaryEnc: this.crypto.encrypt(String(input.baseSalary.amount)),
                salaryCurrency: input.baseSalary.currency,
              }
            : {}),
          fixedTermRuleId: check.fixedTermRuleId,
          trialRuleId: check.trialRuleId,
          ...derogation,
          templateVersionId: null,
          docxFileId: null,
          pdfFileId: null,
          updatedAt: new Date(),
        },
      });
      if (result.count === 0) throw ContractErrors.versionConflict();
      await this.dropFiles(tx, [row.docxFileId, row.pdfFileId]);
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.update',
          entity: 'employment_contract',
          entityId: id,
          siteId: employee.siteId,
          before: termsForAudit(row),
          after: {
            type,
            startDate,
            endDate,
            trialMonths,
            baseSalary: input.baseSalary ? '[changed]' : undefined,
          },
          meta: check.violations.length ? { violations: check.violations, derogation: true } : {},
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async cancel(user: AuthUser, id: string, reason: string): Promise<ContractView> {
    const row = await this.loadInScope(user, id);
    if (row.status !== 'DRAFT' && row.status !== 'SENT_FOR_SIGNATURE') {
      throw ContractErrors.wrongStatus(row.status);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, row, ['DRAFT', 'SENT_FOR_SIGNATURE'], {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: reason,
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.cancel',
          entity: 'employment_contract',
          entityId: id,
          before: { status: row.status },
          after: { status: 'CANCELLED', reason },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // -------------------------------------------------------------------------
  // Documents and signature (CT-02)
  // -------------------------------------------------------------------------

  /** Fills the published version of a template. PDF is added when the converter is reachable. */
  async generate(user: AuthUser, id: string, templateId: string): Promise<ContractView> {
    const row = await this.loadInScope(user, id);
    if (row.status !== 'DRAFT') throw ContractErrors.wrongStatus(row.status);
    const { template, version } = await this.templates.publishedVersion(templateId);
    if (template.kind !== 'CONTRACT' || template.contractType !== row.type) {
      throw ContractErrors.templateMismatch();
    }
    const source = await this.mergeSource(row);
    const docs = await this.render(
      version.fileId,
      source,
      template.language as TemplateLanguage,
      `contrat_${source.contract.number}`,
    );
    await this.prisma.$transaction(async (tx) => {
      const docxFileId = await this.files.save(docs.docx, user.id, tx);
      const pdfFileId = docs.pdf ? await this.files.save(docs.pdf, user.id, tx) : null;
      await this.transition(tx, row, ['DRAFT'], {
        templateVersionId: version.id,
        docxFileId,
        pdfFileId,
      });
      await this.dropFiles(tx, [row.docxFileId, row.pdfFileId]);
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.generate',
          entity: 'employment_contract',
          entityId: id,
          after: { template: template.code, version: version.version, pdf: Boolean(docs.pdf) },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async send(user: AuthUser, id: string): Promise<ContractView> {
    const row = await this.loadInScope(user, id);
    if (row.status !== 'DRAFT') throw ContractErrors.wrongStatus(row.status);
    if (!row.docxFileId) throw ContractErrors.noDocument();
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, row, ['DRAFT'], {
        status: 'SENT_FOR_SIGNATURE',
        sentAt: new Date(),
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.send',
          entity: 'employment_contract',
          entityId: id,
          after: { status: 'SENT_FOR_SIGNATURE' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /**
   * Stores the signed copy (scan or photo). The record then follows the contract: population and
   * base salary are those of the last signed contract.
   */
  async attachSigned(user: AuthUser, id: string, file: UploadedFile): Promise<ContractView> {
    const row = await this.loadInScope(user, id);
    if (!canBeSigned(row)) throw ContractErrors.wrongStatus(row.status);
    const kind = checkUpload(file, ['pdf', 'jpeg', 'png']);
    await this.prisma.$transaction(async (tx) => {
      const signedFileId = await this.files.save(
        { fileName: file.fileName, mimeType: MIME_OF[kind], data: file.data },
        user.id,
        tx,
      );
      await this.transition(tx, row, ['DRAFT', 'SENT_FOR_SIGNATURE'], {
        status: 'SIGNED',
        signedAt: new Date(),
        signedFileId,
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.sign',
          entity: 'employment_contract',
          entityId: id,
          before: { status: row.status },
          after: { status: 'SIGNED', fileName: file.fileName },
        },
        tx,
      );
      await this.followSignedContract(tx, user, row);
    });
    return this.get(user, id);
  }

  // -------------------------------------------------------------------------
  // Amendments
  // -------------------------------------------------------------------------

  async createAmendment(
    user: AuthUser,
    contractId: string,
    input: CreateAmendmentRequest,
  ): Promise<ContractView> {
    const row = await this.loadInScope(user, contractId);
    if (row.status !== 'SIGNED') throw ContractErrors.wrongStatus(row.status);
    if (
      input.effectiveDate < toIsoDate(row.startDate) ||
      (row.endDate && input.effectiveDate > toIsoDate(row.endDate))
    ) {
      throw ContractErrors.invalidParams(['effectiveDate']);
    }
    await this.prisma.$transaction(async (tx) => {
      const last = await tx.contractAmendment.findFirst({
        where: { contractId },
        orderBy: { sequence: 'desc' },
        select: { sequence: true },
      });
      const amendmentId = newId();
      await tx.contractAmendment.create({
        data: {
          id: amendmentId,
          contractId,
          sequence: (last?.sequence ?? 0) + 1,
          effectiveDate: new Date(input.effectiveDate),
          description: input.description,
          baseSalaryEnc: input.baseSalary
            ? this.crypto.encrypt(String(input.baseSalary.amount))
            : null,
          salaryCurrency: input.baseSalary?.currency ?? null,
          createdBy: user.id,
        },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.amendment.create',
          entity: 'contract_amendment',
          entityId: amendmentId,
          after: {
            contractId,
            effectiveDate: input.effectiveDate,
            description: input.description,
            baseSalary: input.baseSalary ? '[set]' : null,
          },
        },
        tx,
      );
    });
    return this.get(user, contractId);
  }

  async generateAmendment(
    user: AuthUser,
    amendmentId: string,
    templateId: string,
  ): Promise<ContractView> {
    const amendment = await this.loadAmendmentInScope(user, amendmentId);
    if (amendment.status !== 'DRAFT') throw ContractErrors.wrongStatus(amendment.status);
    const contract = await this.prisma.employmentContract.findUniqueOrThrow({
      where: { id: amendment.contractId },
    });
    const { template, version } = await this.templates.publishedVersion(templateId);
    if (
      template.kind !== 'AMENDMENT' ||
      (template.contractType !== null && template.contractType !== contract.type)
    ) {
      throw ContractErrors.templateMismatch();
    }
    const source = await this.mergeSource(contract, amendment);
    const docs = await this.render(
      version.fileId,
      source,
      template.language as TemplateLanguage,
      `avenant_${source.amendment!.number}`,
    );
    await this.prisma.$transaction(async (tx) => {
      const docxFileId = await this.files.save(docs.docx, user.id, tx);
      const pdfFileId = docs.pdf ? await this.files.save(docs.pdf, user.id, tx) : null;
      const result = await tx.contractAmendment.updateMany({
        where: { id: amendmentId, status: 'DRAFT' },
        data: { templateVersionId: version.id, docxFileId, pdfFileId },
      });
      if (result.count === 0) throw ContractErrors.versionConflict();
      await this.dropFiles(tx, [amendment.docxFileId, amendment.pdfFileId]);
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.amendment.generate',
          entity: 'contract_amendment',
          entityId: amendmentId,
          after: { template: template.code, version: version.version, pdf: Boolean(docs.pdf) },
        },
        tx,
      );
    });
    return this.get(user, amendment.contractId);
  }

  /** A signed amendment with a new salary updates the contract and the employee record. */
  async signAmendment(
    user: AuthUser,
    amendmentId: string,
    file: UploadedFile,
  ): Promise<ContractView> {
    const amendment = await this.loadAmendmentInScope(user, amendmentId);
    if (amendment.status !== 'DRAFT' || !amendment.docxFileId) {
      throw ContractErrors.wrongStatus(amendment.status);
    }
    const kind = checkUpload(file, ['pdf', 'jpeg', 'png']);
    await this.prisma.$transaction(async (tx) => {
      const signedFileId = await this.files.save(
        { fileName: file.fileName, mimeType: MIME_OF[kind], data: file.data },
        user.id,
        tx,
      );
      const result = await tx.contractAmendment.updateMany({
        where: { id: amendmentId, status: 'DRAFT' },
        data: { status: 'SIGNED', signedAt: new Date(), signedFileId },
      });
      if (result.count === 0) throw ContractErrors.versionConflict();
      const contract = await tx.employmentContract.findUniqueOrThrow({
        where: { id: amendment.contractId },
      });
      if (amendment.baseSalaryEnc && amendment.salaryCurrency) {
        await tx.employmentContract.update({
          where: { id: contract.id },
          data: {
            baseSalaryEnc: amendment.baseSalaryEnc,
            salaryCurrency: amendment.salaryCurrency,
            updatedAt: new Date(),
          },
        });
        await tx.employee.update({
          where: { id: contract.employeeId },
          data: {
            baseSalaryEnc: amendment.baseSalaryEnc,
            salaryCurrency: amendment.salaryCurrency,
            updatedAt: new Date(),
            updatedBy: user.id,
          },
        });
      }
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.amendment.sign',
          entity: 'contract_amendment',
          entityId: amendmentId,
          after: {
            status: 'SIGNED',
            fileName: file.fileName,
            baseSalary: amendment.baseSalaryEnc ? '[changed]' : undefined,
          },
          meta: { contractId: contract.id, employeeId: contract.employeeId },
        },
        tx,
      );
    });
    return this.get(user, amendment.contractId);
  }

  async cancelAmendment(user: AuthUser, amendmentId: string): Promise<ContractView> {
    const amendment = await this.loadAmendmentInScope(user, amendmentId);
    if (amendment.status !== 'DRAFT') throw ContractErrors.wrongStatus(amendment.status);
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.contractAmendment.updateMany({
        where: { id: amendmentId, status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
      if (result.count === 0) throw ContractErrors.versionConflict();
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.amendment.cancel',
          entity: 'contract_amendment',
          entityId: amendmentId,
          after: { status: 'CANCELLED' },
        },
        tx,
      );
    });
    return this.get(user, amendment.contractId);
  }

  // -------------------------------------------------------------------------
  // Deadline decisions (CT-04)
  // -------------------------------------------------------------------------

  async decide(user: AuthUser, contractId: string, input: DecisionRequest): Promise<ContractView> {
    const row = await this.loadInScope(user, contractId);
    if (row.status !== 'SIGNED') throw ContractErrors.decisionNotAllowed();
    const isTrial = (TRIAL_DECISIONS as readonly string[]).includes(input.decision);
    const deadline = isTrial ? 'TRIAL_END' : 'CONTRACT_END';

    await this.prisma.$transaction(async (tx) => {
      // Serialises decisions on one contract.
      await tx.$executeRaw`SELECT id FROM app.employment_contract WHERE id = ${contractId}::uuid FOR UPDATE`;
      const decisions = await tx.contractDecision.findMany({
        where: { contractId, deadline },
        orderBy: { decidedAt: 'desc' },
      });
      let resultContractId: string | null = null;

      if (isTrial) {
        if (!row.trialEndDate || !row.trialMonths) throw ContractErrors.decisionNotAllowed();
        if (decisions[0] && decisions[0].decision !== 'EXTEND_TRIAL') {
          throw ContractErrors.alreadyDecided();
        }
        if (input.decision === 'EXTEND_TRIAL') {
          const months = Number(row.trialMonths);
          const rule = await this.rules.ruleAt('TRIAL_PERIOD', toIsoDate(row.startDate), tx);
          const violations = checkTrialPeriod(
            months,
            row.positionCategory ?? 'WORKER',
            rule.params,
            { alreadyExtended: row.trialExtended },
          );
          if (violations.length > 0) throw ContractErrors.ruleViolation(violations, false);
          const newEnd = periodEnd(addDays(toIsoDate(row.trialEndDate), 1), months);
          await tx.employmentContract.update({
            where: { id: contractId },
            data: { trialEndDate: new Date(newEnd), trialExtended: true, updatedAt: new Date() },
          });
        }
      } else {
        if (!row.endDate || row.type === 'CDI') throw ContractErrors.decisionNotAllowed();
        if (await this.endIsDecided(tx, decisions)) throw ContractErrors.alreadyDecided();
        const salary = this.salaryOf(row);
        const nextStart = addDays(toIsoDate(row.endDate), 1);
        if (input.decision === 'RENEW') {
          if (input.newEndDate <= nextStart) throw ContractErrors.invalidParams(['newEndDate']);
          resultContractId = await this.createDraft(tx, user, {
            employeeId: row.employeeId,
            type: row.type,
            startDate: nextStart,
            endDate: input.newEndDate,
            trialMonths: 0,
            baseSalary: salary,
            derogationReason: input.derogationReason,
            kind: 'RENEWAL',
          });
        } else if (input.decision === 'CONVERT') {
          resultContractId = await this.createDraft(tx, user, {
            employeeId: row.employeeId,
            type: 'CDI',
            startDate: nextStart,
            endDate: null,
            trialMonths: 0,
            baseSalary: salary,
            kind: 'CONVERSION',
          });
        }
      }

      const decisionId = newId();
      await tx.contractDecision.create({
        data: {
          id: decisionId,
          contractId,
          deadline,
          decision: input.decision,
          note: input.note ?? null,
          resultContractId,
          decidedBy: user.id,
        },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'contract.decision',
          entity: 'employment_contract',
          entityId: contractId,
          after: { deadline, decision: input.decision, note: input.note ?? null, resultContractId },
        },
        tx,
      );
    });
    return this.get(user, contractId);
  }

  /**
   * A contract end is settled by a decision, unless the contract it created was cancelled since:
   * the deadline then comes back so that someone decides again.
   */
  async endIsDecided(tx: Tx, decisions: readonly ContractDecision[]): Promise<boolean> {
    for (const d of decisions) {
      if (!d.resultContractId) return true;
      const result = await tx.employmentContract.findUnique({
        where: { id: d.resultContractId },
        select: { status: true },
      });
      if (result && result.status !== 'CANCELLED') return true;
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async createDraft(tx: Tx, user: AuthUser, terms: DraftTerms): Promise<string> {
    const employee = await this.employeeForContract(tx, terms.employeeId, terms.startDate);
    const others = await this.liveContracts(tx, terms.employeeId);
    assertNoOverlap(others, terms.startDate, terms.endDate);
    const previous = others[others.length - 1];
    const kind = terms.kind ?? deduceKind(terms.type, previous?.type);
    const check = await this.checkRules(tx, {
      type: terms.type,
      kind,
      startDate: terms.startDate,
      endDate: terms.endDate,
      trialMonths: terms.trialMonths,
      category: employee.category,
      others,
    });
    const derogation = this.derogation(user, check.violations, terms.derogationReason);
    const last = await tx.employmentContract.findFirst({
      where: { employeeId: terms.employeeId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    const id = newId();
    await tx.employmentContract.create({
      data: {
        id,
        employeeId: terms.employeeId,
        sequence: (last?.sequence ?? 0) + 1,
        type: terms.type,
        kind,
        startDate: new Date(terms.startDate),
        endDate: terms.endDate ? new Date(terms.endDate) : null,
        trialMonths: terms.trialMonths > 0 ? terms.trialMonths : null,
        trialEndDate:
          terms.trialMonths > 0 ? new Date(periodEnd(terms.startDate, terms.trialMonths)) : null,
        positionCategory: employee.category,
        baseSalaryEnc: terms.baseSalary
          ? this.crypto.encrypt(String(terms.baseSalary.amount))
          : null,
        salaryCurrency: terms.baseSalary?.currency ?? null,
        previousContractId: previous?.id ?? null,
        fixedTermRuleId: check.fixedTermRuleId,
        trialRuleId: check.trialRuleId,
        ...derogation,
        createdBy: user.id,
      },
    });
    await this.audit.record(
      {
        actor: actorOf(user),
        action: 'contract.create',
        entity: 'employment_contract',
        entityId: id,
        siteId: employee.siteId,
        after: {
          employeeId: terms.employeeId,
          type: terms.type,
          kind,
          startDate: terms.startDate,
          endDate: terms.endDate,
          trialMonths: terms.trialMonths,
          baseSalary: terms.baseSalary ? '[set]' : null,
        },
        meta: check.violations.length
          ? { violations: check.violations, derogationReason: terms.derogationReason }
          : {},
      },
      tx,
    );
    return id;
  }

  /** Rule versions in force on the start date, and what the terms break (CT-03). */
  private async checkRules(
    tx: Tx,
    p: {
      type: ContractType;
      kind: ContractKind;
      startDate: string;
      endDate: string | null;
      trialMonths: number;
      category: string;
      others: readonly EmploymentContract[];
    },
  ): Promise<RuleCheck> {
    const out: RuleCheck = { violations: [], fixedTermRuleId: null, trialRuleId: null };
    if (p.type === 'CDD' && p.endDate) {
      const rule = await this.rules.ruleAt('FIXED_TERM_CONTRACT', p.startDate, tx);
      out.fixedTermRuleId = rule.id;
      out.violations.push(
        ...checkFixedTermContract(
          currentFixedTermChain(p.others.filter((c) => c.startDate < new Date(p.startDate))),
          {
            kind: p.kind === 'RENEWAL' ? 'RENEWAL' : 'INITIAL',
            startDate: p.startDate,
            endDate: p.endDate,
          },
          rule.params,
        ),
      );
    }
    if (p.trialMonths > 0) {
      const rule = await this.rules.ruleAt('TRIAL_PERIOD', p.startDate, tx);
      out.trialRuleId = rule.id;
      out.violations.push(...checkTrialPeriod(p.trialMonths, p.category, rule.params));
    }
    return out;
  }

  /** Breaking a rule needs the override permission and a written reason, both kept. */
  private derogation(
    user: AuthUser,
    violations: RuleViolation[],
    reason: string | undefined,
  ): { derogationReason: string | null; derogationBy: string | null; derogationAt: Date | null } {
    if (violations.length === 0) {
      return { derogationReason: null, derogationBy: null, derogationAt: null };
    }
    const canOverride = can(user.role, 'contract.rule:override');
    if (!canOverride || !reason) throw ContractErrors.ruleViolation(violations, canOverride);
    return { derogationReason: reason, derogationBy: user.id, derogationAt: new Date() };
  }

  private async employeeForContract(
    tx: Tx,
    employeeId: string,
    startDate: string,
  ): Promise<{ category: string; siteId: string }> {
    const employee = await tx.employee.findUnique({
      where: { id: employeeId },
      select: {
        status: true,
        hireDate: true,
        siteId: true,
        deletedAt: true,
        position: { select: { category: true } },
      },
    });
    if (!employee || employee.deletedAt) throw ContractErrors.notFound();
    if (employee.status !== 'ACTIVE') throw ContractErrors.employeeNotActive();
    if (startDate < toIsoDate(employee.hireDate)) throw ContractErrors.startBeforeHire();
    return { category: employee.position?.category ?? 'WORKER', siteId: employee.siteId };
  }

  /** Contracts that still count (not cancelled), oldest first. */
  private liveContracts(
    tx: Tx,
    employeeId: string,
    excludeId?: string,
  ): Promise<EmploymentContract[]> {
    return tx.employmentContract.findMany({
      where: {
        employeeId,
        status: { not: 'CANCELLED' },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      orderBy: { startDate: 'asc' },
    });
  }

  /** The employee record follows the last signed contract: population and base salary. */
  private async followSignedContract(
    tx: Tx,
    user: AuthUser,
    row: EmploymentContract,
  ): Promise<void> {
    const later = await tx.employmentContract.count({
      where: {
        employeeId: row.employeeId,
        status: 'SIGNED',
        startDate: { gt: row.startDate },
        id: { not: row.id },
      },
    });
    if (later > 0) return;
    const employee = await tx.employee.findUniqueOrThrow({
      where: { id: row.employeeId },
      select: { population: true, baseSalaryEnc: true, salaryCurrency: true, siteId: true },
    });
    const population = POPULATION_OF[row.type];
    const salaryChanged =
      row.baseSalaryEnc !== null &&
      (employee.baseSalaryEnc === null ||
        this.crypto.decrypt(employee.baseSalaryEnc) !== this.crypto.decrypt(row.baseSalaryEnc) ||
        employee.salaryCurrency !== row.salaryCurrency);
    if (population === employee.population && !salaryChanged) return;
    await tx.employee.update({
      where: { id: row.employeeId },
      data: {
        population,
        ...(salaryChanged
          ? { baseSalaryEnc: row.baseSalaryEnc, salaryCurrency: row.salaryCurrency }
          : {}),
        updatedAt: new Date(),
        updatedBy: user.id,
      },
    });
    await this.audit.record(
      {
        actor: actorOf(user),
        action: 'employee.update',
        entity: 'employee',
        entityId: row.employeeId,
        siteId: employee.siteId,
        before: { population: employee.population },
        after: { population, baseSalary: salaryChanged ? '[changed]' : undefined },
        meta: { source: 'contract.sign', contractId: row.id },
      },
      tx,
    );
  }

  private async mergeSource(
    row: EmploymentContract,
    amendment?: ContractAmendment,
  ): Promise<MergeSource> {
    const e = await this.prisma.employee.findUniqueOrThrow({
      where: { id: row.employeeId },
      include: { site: true, department: true, position: true },
    });
    const number = contractNumber(e.employeeNumber, row.sequence);
    return {
      companyName: this.config.get('COMPANY_LEGAL_NAME'),
      today: toIsoDate(new Date()),
      employee: {
        employeeNumber: e.employeeNumber,
        gender: e.gender,
        lastName: e.lastName,
        firstNames: e.firstNames,
        birthDate: toIsoDate(e.birthDate),
        nationality: e.nationality,
        idNumber: e.idNumberEnc ? this.crypto.decrypt(e.idNumberEnc) : null,
        phone: e.phone,
      },
      siteName: e.site.name,
      departmentName: e.department?.name ?? null,
      position: e.position ? { title: e.position.title, category: e.position.category } : null,
      contract: {
        number,
        type: row.type,
        startDate: toIsoDate(row.startDate),
        endDate: row.endDate ? toIsoDate(row.endDate) : null,
        trialMonths: row.trialMonths ? Number(row.trialMonths) : null,
        trialEndDate: row.trialEndDate ? toIsoDate(row.trialEndDate) : null,
        salary: this.salaryOf(row),
      },
      ...(amendment
        ? {
            amendment: {
              number: amendmentNumber(number, amendment.sequence),
              effectiveDate: toIsoDate(amendment.effectiveDate),
              description: amendment.description,
              salary: this.salaryOf(amendment),
            },
          }
        : {}),
    };
  }

  /** Word document, plus PDF when the converter answers. Missing data stops the generation. */
  private async render(
    templateFileId: string,
    source: MergeSource,
    language: TemplateLanguage,
    baseName: string,
  ): Promise<{ docx: StoredFileContent; pdf: StoredFileContent | null }> {
    const template = await this.files.read(templateFileId);
    const { data, missing } = renderDocx(template.data, mergeValues(source, language));
    if (missing.length > 0) throw ContractErrors.missingFields(missing);
    const docx = { fileName: `${baseName}.docx`, mimeType: DOCX_MIME, data };
    if (!this.pdf.available) return { docx, pdf: null };
    try {
      const pdf = await this.pdf.fromDocx(data, docx.fileName);
      return { docx, pdf: { fileName: `${baseName}.pdf`, mimeType: PDF_MIME, data: pdf } };
    } catch {
      this.logger.warn(`PDF not produced for ${baseName}; the Word document is kept`);
      return { docx, pdf: null };
    }
  }

  private salaryOf(row: {
    baseSalaryEnc: Uint8Array | null;
    salaryCurrency: Currency | null;
  }): Money | null {
    return row.baseSalaryEnc && row.salaryCurrency
      ? { amount: Number(this.crypto.decrypt(row.baseSalaryEnc)), currency: row.salaryCurrency }
      : null;
  }

  /** Changes a contract only if nobody changed its status in the meantime. */
  private async transition(
    tx: Tx,
    row: EmploymentContract,
    from: EmploymentContract['status'][],
    data: Prisma.EmploymentContractUpdateManyMutationInput,
  ): Promise<void> {
    const result = await tx.employmentContract.updateMany({
      where: { id: row.id, status: { in: from }, rowVersion: row.rowVersion },
      data: { ...data, updatedAt: new Date() },
    });
    if (result.count === 0) throw ContractErrors.versionConflict();
  }

  private async dropFiles(tx: Tx, ids: (string | null)[]): Promise<void> {
    const list = ids.filter((id): id is string => id !== null);
    if (list.length) await tx.storedFile.deleteMany({ where: { id: { in: list } } });
  }

  private async loadInScope(user: AuthUser, id: string): Promise<EmploymentContract> {
    const row = await this.prisma.employmentContract.findUnique({ where: { id } });
    if (!row) throw ContractErrors.notFound();
    await this.scope.assertEmployeeInScope(user, row.employeeId);
    return row;
  }

  private async loadAmendmentInScope(user: AuthUser, id: string): Promise<ContractAmendment> {
    const amendment = await this.prisma.contractAmendment.findUnique({
      where: { id },
      include: { contract: { select: { employeeId: true } } },
    });
    if (!amendment) throw ContractErrors.notFound();
    await this.scope.assertEmployeeInScope(user, amendment.contract.employeeId);
    const { contract: _contract, ...rest } = amendment;
    return rest;
  }

  /** Renewals used in the current run of CDDs, against the rule in force for the last one. */
  private async renewalCounter(
    rows: readonly ContractRow[],
  ): Promise<ContractChainView['renewals']> {
    const live = rows.filter((r) => r.status !== 'CANCELLED');
    const chain = currentFixedTermChain(live);
    if (chain.length === 0) return null;
    const last = chain[chain.length - 1]!;
    let rule;
    try {
      rule = await this.rules.ruleAt('FIXED_TERM_CONTRACT', last.startDate);
    } catch {
      return null;
    }
    const end = chain.reduce(
      (max, c) => (c.endDate && c.endDate > max ? c.endDate : max),
      last.startDate,
    );
    return {
      used: chain.filter((c) => c.kind === 'RENEWAL').length,
      max: rule.params.maxRenewals,
      totalMonths: durationMonths(chain[0]!.startDate, end),
      maxTotalMonths: rule.params.maxTotalMonths,
      rulesValidated: rule.validated,
    };
  }

  private async views(
    user: AuthUser,
    rows: readonly ContractRow[],
    employeeNumber: string,
  ): Promise<ContractView[]> {
    const versionIds = rows.flatMap((r) => [
      r.templateVersionId,
      ...r.amendments.map((a) => a.templateVersionId),
    ]);
    const versions = await this.prisma.contractTemplateVersion.findMany({
      where: { id: { in: versionIds.filter((v): v is string => v !== null) } },
      include: { template: { select: { id: true, name: true } } },
    });
    const versionMap = new Map(
      versions.map((v) => [v.id, { id: v.template.id, name: v.template.name, version: v.version }]),
    );
    const signedIds = rows.flatMap((r) => [
      r.signedFileId,
      ...r.amendments.map((a) => a.signedFileId),
    ]);
    const signed = await this.prisma.storedFile.findMany({
      where: { id: { in: signedIds.filter((v): v is string => v !== null) } },
      select: { id: true, fileName: true },
    });
    const signedNames = new Map(signed.map((f) => [f.id, f.fileName]));
    const userIds = rows.flatMap((r) => [
      r.createdBy,
      r.derogationBy,
      ...r.amendments.map((a) => a.createdBy),
      ...r.decisions.map((d) => d.decidedBy),
    ]);
    const users = await this.prisma.userAccount.findMany({
      where: { id: { in: userIds.filter((v): v is string => v !== null) } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    const nameOf = (id: string | null) => (id ? (names.get(id) ?? null) : null);
    const showSalary = can(user.role, 'employee.salary:read');
    const tpl = (id: string | null) => (id ? (versionMap.get(id) ?? null) : null);
    const docs = (r: {
      docxFileId: string | null;
      pdfFileId: string | null;
      signedFileId: string | null;
    }) => ({
      docx: r.docxFileId !== null,
      pdf: r.pdfFileId !== null,
      signed: r.signedFileId ? (signedNames.get(r.signedFileId) ?? '') : null,
    });

    return rows.map((r) => {
      const number = contractNumber(employeeNumber, r.sequence);
      const amendments: AmendmentView[] = [...r.amendments]
        .sort((a, b) => a.sequence - b.sequence)
        .map((a) => ({
          id: a.id,
          number: amendmentNumber(number, a.sequence),
          effectiveDate: toIsoDate(a.effectiveDate),
          description: a.description,
          ...(showSalary ? { baseSalary: this.salaryOf(a) } : {}),
          status: a.status,
          template: tpl(a.templateVersionId),
          documents: docs(a),
          createdAt: a.createdAt.toISOString(),
          createdBy: nameOf(a.createdBy),
        }));
      const decisions: DeadlineDecisionView[] = [...r.decisions]
        .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime())
        .map((d) => ({
          id: d.id,
          deadline: d.deadline,
          decision: d.decision,
          note: d.note,
          decidedAt: d.decidedAt.toISOString(),
          decidedBy: nameOf(d.decidedBy),
          resultContractId: d.resultContractId,
        }));
      return {
        id: r.id,
        number,
        employeeId: r.employeeId,
        type: r.type,
        kind: r.kind,
        status: r.status,
        startDate: toIsoDate(r.startDate),
        endDate: r.endDate ? toIsoDate(r.endDate) : null,
        trialEndDate: r.trialEndDate ? toIsoDate(r.trialEndDate) : null,
        trialMonths: r.trialMonths ? Number(r.trialMonths) : null,
        ...(showSalary ? { baseSalary: this.salaryOf(r) } : {}),
        previousContractId: r.previousContractId,
        template: tpl(r.templateVersionId),
        documents: docs(r),
        derogation:
          r.derogationReason && r.derogationAt
            ? {
                reason: r.derogationReason,
                by: nameOf(r.derogationBy),
                at: r.derogationAt.toISOString(),
              }
            : null,
        cancelReason: r.cancelReason,
        sentAt: r.sentAt?.toISOString() ?? null,
        signedAt: r.signedAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        createdBy: nameOf(r.createdBy),
        amendments,
        decisions,
        rowVersion: String(r.rowVersion),
      };
    });
  }
}

const contractInclude = { amendments: true, decisions: true } as const;

function canBeSigned(row: EmploymentContract): boolean {
  return row.status === 'SENT_FOR_SIGNATURE' || (row.status === 'DRAFT' && row.docxFileId !== null);
}

/** INITIAL, RENEWAL (CDD after CDD) or CONVERSION (CDI after a CDD or daily contract). */
function deduceKind(type: ContractType, previousType: ContractType | undefined): ContractKind {
  if (!previousType) return 'INITIAL';
  if (type === 'CDI' && previousType !== 'CDI') return 'CONVERSION';
  if (type === 'CDD' && previousType === 'CDD') return 'RENEWAL';
  return 'INITIAL';
}

/** The CDDs signed or in progress since the last contract of another type, oldest first. */
function currentFixedTermChain(
  contracts: readonly Pick<EmploymentContract, 'type' | 'kind' | 'startDate' | 'endDate'>[],
): ChainContract[] {
  const sorted = [...contracts].sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
  let start = 0;
  sorted.forEach((c, i) => {
    if (c.type !== 'CDD') start = i + 1;
  });
  return sorted.slice(start).map((c) => ({
    kind: c.kind,
    startDate: toIsoDate(c.startDate),
    endDate: c.endDate ? toIsoDate(c.endDate) : null,
  }));
}

/** Two contracts of one employee cannot cover the same day. */
function assertNoOverlap(
  others: readonly EmploymentContract[],
  startDate: string,
  endDate: string | null,
): void {
  const end = endDate ?? '9999-12-31';
  for (const c of others) {
    const cStart = toIsoDate(c.startDate);
    const cEnd = c.endDate ? toIsoDate(c.endDate) : '9999-12-31';
    if (cStart <= end && startDate <= cEnd) throw ContractErrors.overlap();
  }
}

function termsForAudit(row: EmploymentContract): Record<string, unknown> {
  return {
    type: row.type,
    startDate: toIsoDate(row.startDate),
    endDate: row.endDate ? toIsoDate(row.endDate) : null,
    trialMonths: row.trialMonths ? Number(row.trialMonths) : null,
  };
}
