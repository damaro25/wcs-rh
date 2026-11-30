import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AppConfig } from '../config/app-config.service';

/**
 * Turns a Word document into PDF through Gotenberg (LibreOffice in a container, ADR 0008).
 * When GOTENBERG_URL is not set, PDF is reported as unavailable and only Word documents are made.
 */
@Injectable()
export class PdfConverter {
  private readonly logger = new Logger(PdfConverter.name);

  constructor(private readonly config: AppConfig) {}

  get available(): boolean {
    return Boolean(this.config.get('GOTENBERG_URL'));
  }

  async fromDocx(docx: Buffer, fileName = 'document.docx'): Promise<Buffer> {
    const base = this.config.get('GOTENBERG_URL');
    if (!base) throw unavailable();
    const form = new FormData();
    form.append(
      'files',
      new Blob([new Uint8Array(docx)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      fileName.endsWith('.docx') ? fileName : `${fileName}.docx`,
    );
    const url = `${base.replace(/\/+$/, '')}/forms/libreoffice/convert`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(this.config.get('PDF_TIMEOUT_MS')),
      });
      if (!res.ok) {
        this.logger.warn(`PDF conversion failed with HTTP ${res.status}`);
        throw unavailable();
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.warn(`PDF converter unreachable: ${(error as Error).message}`);
      throw unavailable();
    }
  }
}

function unavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PDF_UNAVAILABLE',
    message: 'contracts.errors.pdfUnavailable',
  });
}
