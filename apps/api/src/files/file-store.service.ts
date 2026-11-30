import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { newId } from '@wcs-rh/shared';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

export interface StoredFileContent {
  fileName: string;
  mimeType: string;
  data: Buffer;
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const PDF_MIME = 'application/pdf';

/**
 * Files kept in PostgreSQL, encrypted with the data keys: one backup covers data and documents,
 * and a stolen dump reveals nothing (ADR 0008).
 */
@Injectable()
export class FileStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async save(
    file: StoredFileContent,
    createdBy: string | null,
    tx: Tx = this.prisma,
  ): Promise<string> {
    const id = newId();
    await tx.storedFile.create({
      data: {
        id,
        fileName: file.fileName.slice(0, 200),
        mimeType: file.mimeType,
        size: file.data.length,
        sha256: createHash('sha256').update(file.data).digest('hex'),
        data: this.crypto.encryptBytes(file.data),
        createdBy,
      },
    });
    return id;
  }

  async read(id: string): Promise<StoredFileContent> {
    const row = await this.prisma.storedFile.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' });
    const data = this.crypto.decryptBytes(row.data);
    if (createHash('sha256').update(data).digest('hex') !== row.sha256) {
      throw new Error(`Stored file ${id} failed its integrity check`);
    }
    return { fileName: row.fileName, mimeType: row.mimeType, data };
  }
}
