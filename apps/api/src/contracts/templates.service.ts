import { Injectable } from '@nestjs/common';
import { ContractTemplate, ContractTemplateVersion, Prisma } from '@prisma/client';
import {
  type CreateTemplateRequest,
  type TemplateLanguage,
  type TemplateVersionView,
  type TemplateView,
  AMENDMENT_ONLY_FIELDS,
  isMergeField,
  newId,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { AppConfig } from '../config/app-config.service';
import { actorOf } from '../employees/employees.service';
import { toIsoDate } from '../employees/employee-history';
import { DOCX_MIME, FileStore, PDF_MIME, StoredFileContent } from '../files/file-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { ContractErrors } from './contract-errors';
import { TemplateError, renderDocx, templateFields } from './docx';
import { mergeValues, sampleSource } from './merge-values';
import { PdfConverter } from './pdf-converter.service';
import { UploadedFile, checkUpload } from './uploaded-file';

type TemplateWithVersions = ContractTemplate & { versions: ContractTemplateVersion[] };

/** Word templates with merge fields, versioned DRAFT → PUBLISHED → RETIRED (CT-01). */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStore,
    private readonly pdf: PdfConverter,
    private readonly audit: AuditService,
    private readonly config: AppConfig,
  ) {}

  async list(): Promise<TemplateView[]> {
    const rows = await this.prisma.contractTemplate.findMany({
      include: { versions: { orderBy: { version: 'desc' } } },
      orderBy: [{ kind: 'asc' }, { code: 'asc' }, { language: 'asc' }],
    });
    const names = await this.fileNames(rows.flatMap((t) => t.versions.map((v) => v.fileId)));
    return rows.map((t) => toTemplateView(t, names));
  }

  async get(id: string): Promise<TemplateView> {
    const row = await this.prisma.contractTemplate.findUnique({
      where: { id },
      include: { versions: { orderBy: { version: 'desc' } } },
    });
    if (!row) throw ContractErrors.notFound();
    return toTemplateView(row, await this.fileNames(row.versions.map((v) => v.fileId)));
  }

  async create(user: AuthUser, input: CreateTemplateRequest): Promise<TemplateView> {
    const id = newId();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.contractTemplate.create({
          data: {
            id,
            code: input.code,
            name: input.name,
            kind: input.kind,
            contractType: input.kind === 'AMENDMENT' ? null : input.contractType,
            language: input.language,
            createdBy: user.id,
          },
        });
        await this.audit.record(
          {
            actor: actorOf(user),
            action: 'template.create',
            entity: 'contract_template',
            entityId: id,
            after: input,
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ContractErrors.duplicateTemplate();
      }
      throw error;
    }
    return this.get(id);
  }

  /** Adds a draft version from a Word file, after checking every merge field it uses. */
  async addVersion(user: AuthUser, templateId: string, file: UploadedFile): Promise<TemplateView> {
    const template = await this.prisma.contractTemplate.findUnique({ where: { id: templateId } });
    if (!template) throw ContractErrors.notFound();
    checkUpload(file, ['docx']);
    let fields: string[];
    try {
      fields = templateFields(file.data);
    } catch (error) {
      if (error instanceof TemplateError)
        throw ContractErrors.invalidTemplate(error.code, error.details);
      throw error;
    }
    const unknown = fields.filter(
      (f) =>
        !isMergeField(f) ||
        (template.kind === 'CONTRACT' && (AMENDMENT_ONLY_FIELDS as readonly string[]).includes(f)),
    );
    if (unknown.length > 0) throw ContractErrors.unknownFields(unknown);

    await this.prisma.$transaction(async (tx) => {
      const last = await tx.contractTemplateVersion.findFirst({
        where: { templateId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (last?.version ?? 0) + 1;
      const fileId = await this.files.save(
        { fileName: file.fileName, mimeType: DOCX_MIME, data: file.data },
        user.id,
        tx,
      );
      const id = newId();
      await tx.contractTemplateVersion.create({
        data: { id, templateId, version, fileId, fields, createdBy: user.id },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'template.version.add',
          entity: 'contract_template',
          entityId: templateId,
          after: { version, fileName: file.fileName, fields },
        },
        tx,
      );
    });
    return this.get(templateId);
  }

  /** The published version is used for new documents; the one it replaces is retired. */
  async publish(user: AuthUser, versionId: string): Promise<TemplateView> {
    const version = await this.version(versionId);
    if (version.status === 'PUBLISHED') return this.get(version.templateId);
    await this.prisma.$transaction(async (tx) => {
      await tx.contractTemplateVersion.updateMany({
        where: { templateId: version.templateId, status: 'PUBLISHED' },
        data: { status: 'RETIRED' },
      });
      await tx.contractTemplateVersion.update({
        where: { id: versionId },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishedBy: user.id },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'template.version.publish',
          entity: 'contract_template',
          entityId: version.templateId,
          after: { version: version.version },
        },
        tx,
      );
    });
    return this.get(version.templateId);
  }

  async versionFile(versionId: string): Promise<StoredFileContent> {
    const version = await this.version(versionId);
    return this.files.read(version.fileId);
  }

  /** The template filled with a fictitious employee, to check the layout before publishing. */
  async preview(versionId: string, format: 'docx' | 'pdf'): Promise<StoredFileContent> {
    const version = await this.prisma.contractTemplateVersion.findUnique({
      where: { id: versionId },
      include: { template: true },
    });
    if (!version) throw ContractErrors.notFound();
    const source = await this.files.read(version.fileId);
    const values = mergeValues(
      sampleSource(this.config.get('COMPANY_LEGAL_NAME'), toIsoDate(new Date())),
      version.template.language as TemplateLanguage,
    );
    const filled = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, v ?? '…']),
    ) as Record<string, string>;
    const docx = renderDocx(source.data, filled).data;
    const base = `apercu_${version.template.code}_v${version.version}`;
    if (format === 'docx') return { fileName: `${base}.docx`, mimeType: DOCX_MIME, data: docx };
    return {
      fileName: `${base}.pdf`,
      mimeType: PDF_MIME,
      data: await this.pdf.fromDocx(docx, `${base}.docx`),
    };
  }

  /** Published version of a template, with what a document needs to be made from it. */
  async publishedVersion(templateId: string): Promise<{
    template: ContractTemplate;
    version: ContractTemplateVersion;
  }> {
    const template = await this.prisma.contractTemplate.findUnique({
      where: { id: templateId },
      include: { versions: { where: { status: 'PUBLISHED' }, take: 1 } },
    });
    if (!template) throw ContractErrors.notFound();
    const version = template.versions[0];
    if (!version) throw ContractErrors.templateNotPublished();
    return { template, version };
  }

  private async version(id: string): Promise<ContractTemplateVersion> {
    const version = await this.prisma.contractTemplateVersion.findUnique({ where: { id } });
    if (!version) throw ContractErrors.notFound();
    return version;
  }

  private async fileNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.storedFile.findMany({
      where: { id: { in: ids } },
      select: { id: true, fileName: true },
    });
    return new Map(rows.map((r) => [r.id, r.fileName]));
  }
}

function toVersionView(
  v: ContractTemplateVersion,
  names: Map<string, string>,
): TemplateVersionView {
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    fileName: names.get(v.fileId) ?? '',
    fields: v.fields,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.createdBy,
    publishedAt: v.publishedAt?.toISOString() ?? null,
  };
}

function toTemplateView(t: TemplateWithVersions, names: Map<string, string>): TemplateView {
  const published = t.versions.find((v) => v.status === 'PUBLISHED');
  return {
    id: t.id,
    code: t.code,
    name: t.name,
    kind: t.kind,
    contractType: t.contractType,
    language: t.language as TemplateLanguage,
    published: published ? toVersionView(published, names) : null,
    versions: t.versions.map((v) => toVersionView(v, names)),
  };
}
