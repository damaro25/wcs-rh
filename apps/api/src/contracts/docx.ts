import Docxtemplater from 'docxtemplater';
import InspectModule from 'docxtemplater/js/inspect-module.js';
import PizZip from 'pizzip';

/**
 * Word templates with merge fields written {{employee.lastName}} (CT-01). Plain functions, so the
 * seed can build and check templates too. A field is looked up by its full dotted name.
 */
const DELIMITERS = { start: '{{', end: '}}' };

interface ParserContext {
  scopeList?: unknown[];
  meta?: { part?: { module?: string } };
}

/**
 * Looks a field up by its full dotted name in the root data, also inside conditional sections
 * ({{#contract.trialMonths}}…{{/contract.trialMonths}} prints its content only when the field has
 * a value). Plain fields without a value are collected in `missing`.
 */
function makeParser(missing: Set<string>) {
  return (tag: string) => {
    const name = tag.trim();
    return {
      get(scope: unknown, context?: ParserContext) {
        if (name === '.') return scope;
        const root = (context?.scopeList?.[0] ?? scope) as Record<string, unknown>;
        const value = root[name];
        const isSection = context?.meta?.part?.module === 'loop';
        if ((value === null || value === undefined || value === '') && !isSection) {
          missing.add(name);
          return '';
        }
        return value ?? null;
      },
    };
  };
}

export class TemplateError extends Error {
  constructor(
    readonly code: 'INVALID_DOCX' | 'TEMPLATE_SYNTAX',
    readonly details: string[] = [],
  ) {
    super(code);
  }
}

function open(buffer: Buffer, modules: unknown[] = [], missing = new Set<string>()): Docxtemplater {
  let zip: PizZip;
  try {
    zip = new PizZip(buffer);
  } catch {
    throw new TemplateError('INVALID_DOCX');
  }
  if (!zip.file('word/document.xml')) throw new TemplateError('INVALID_DOCX');
  try {
    return new Docxtemplater(zip, {
      delimiters: DELIMITERS,
      paragraphLoop: true,
      linebreaks: true,
      parser: makeParser(missing),
      errorLogging: false,
      modules,
    } as Docxtemplater.DXT.ConstructorOptions);
  } catch (error) {
    const errors = (
      error as { properties?: { errors?: Array<{ properties?: { explanation?: string } }> } }
    ).properties?.errors;
    throw new TemplateError(
      'TEMPLATE_SYNTAX',
      (errors ?? []).map((e) => e.properties?.explanation ?? 'syntax error'),
    );
  }
}

/** Merge fields used in a template, conditions included, sorted and without duplicates. */
export function templateFields(buffer: Buffer): string[] {
  const inspect = new InspectModule();
  open(buffer, [inspect]);
  const names = new Set<string>();
  const walk = (tags: Record<string, unknown>) => {
    for (const [name, inner] of Object.entries(tags)) {
      names.add(name.trim());
      if (inner && typeof inner === 'object') walk(inner as Record<string, unknown>);
    }
  };
  walk(inspect.getAllTags() as Record<string, unknown>);
  return [...names].sort();
}

/**
 * Fills a template. Fields without a value are returned in `missing` (and printed empty): the
 * caller refuses the document when the list is not empty.
 */
export function renderDocx(
  buffer: Buffer,
  values: Record<string, string | null>,
): { data: Buffer; missing: string[] } {
  const missing = new Set<string>();
  const doc = open(buffer, [], missing);
  doc.render(values);
  return {
    data: doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' }),
    missing: [...missing].sort(),
  };
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Builds a minimal Word document from paragraphs (a leading "# " makes a bold title). Used for the
 * default templates of the demo data, which the HR department replaces with its own.
 */
export function buildDocx(paragraphs: readonly string[]): Buffer {
  const body = paragraphs
    .map((p) => {
      const title = p.startsWith('# ');
      const text = escapeXml(title ? p.slice(2) : p);
      const runProps = title ? '<w:rPr><w:b/><w:sz w:val="28"/></w:rPr>' : '';
      const paraProps = title ? '<w:pPr><w:jc w:val="center"/></w:pPr>' : '';
      return `<w:p>${paraProps}<w:r>${runProps}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    })
    .join('');
  const zip = new PizZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>',
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${body}<w:sectPr/></w:body></w:document>`,
  );
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/** Plain text of a document, for tests and previews. */
export function docxText(buffer: Buffer): string {
  const xml = new PizZip(buffer).file('word/document.xml')?.asText() ?? '';
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}
