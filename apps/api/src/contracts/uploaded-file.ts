import { MAX_UPLOAD_BYTES } from '@wcs-rh/shared';
import { DOCX_MIME, PDF_MIME } from '../files/file-store.service';
import { ContractErrors } from './contract-errors';

/** Raw body of an upload route, with the file name sent in the X-File-Name header. */
export interface UploadedFile {
  fileName: string;
  data: Buffer;
}

export type FileKind = 'docx' | 'pdf' | 'jpeg' | 'png';

export const MIME_OF: Record<FileKind, string> = {
  docx: DOCX_MIME,
  pdf: PDF_MIME,
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/** Content types accepted as raw upload bodies (registered in bootstrap.ts). */
export const UPLOAD_CONTENT_TYPES = ['application/octet-stream', ...Object.values(MIME_OF)];

/** Type of a file from its first bytes: the extension and the declared type are not trusted. */
export function sniff(data: Buffer): FileKind | null {
  if (data.length < 4) return null;
  if (data.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) return 'docx';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpeg';
  if (data[0] === 0x89 && data.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  return null;
}

/** Checks size and type; returns the file kind. */
export function checkUpload(file: UploadedFile, allowed: readonly FileKind[]): FileKind {
  if (!Buffer.isBuffer(file.data) || file.data.length === 0) throw ContractErrors.invalidFile();
  if (file.data.length > MAX_UPLOAD_BYTES) throw ContractErrors.invalidFile();
  const kind = sniff(file.data);
  if (!kind || !allowed.includes(kind)) throw ContractErrors.invalidFile();
  return kind;
}

/** File name from the X-File-Name header (URI-encoded), reduced to safe characters. */
export function uploadName(header: unknown, fallback: string): string {
  let name = typeof header === 'string' ? header : '';
  try {
    name = decodeURIComponent(name);
  } catch {
    name = '';
  }
  name = [...name]
    .filter((ch) => ch.charCodeAt(0) >= 0x20)
    .join('')
    .replace(/[\\/]/g, '_')
    .replace(/["<>|:*?]/g, '')
    .trim()
    .slice(0, 150);
  return name || fallback;
}

/** Content-Disposition value safe for any file name (RFC 6266 / 5987). */
export function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
