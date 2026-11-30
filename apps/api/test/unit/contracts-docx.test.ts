import { describe, expect, it } from 'vitest';
import {
  TemplateError,
  buildDocx,
  docxText,
  renderDocx,
  templateFields,
} from '../../src/contracts/docx';
import { mergeValues, sampleSource } from '../../src/contracts/merge-values';
import { attachment, sniff, uploadName } from '../../src/contracts/uploaded-file';

const template = buildDocx([
  '# CONTRAT',
  'Entre {{company.name}} et {{employee.fullName}}.',
  '{{#contract.trialMonths}}Essai de {{contract.trialMonths}} jusqu’au {{contract.trialEndDate}}.{{/contract.trialMonths}}',
  'Fin : {{contract.endDate}}',
]);

describe('Word templates', () => {
  it('lists every field, conditions included', () => {
    expect(templateFields(template)).toEqual([
      'company.name',
      'contract.endDate',
      'contract.trialEndDate',
      'contract.trialMonths',
      'employee.fullName',
    ]);
  });

  it('prints a condition only when its field has a value', () => {
    const base = {
      'company.name': 'WCS',
      'employee.fullName': 'CAMARA Aïssatou',
      'contract.endDate': '31/12/2027',
    };
    const without = renderDocx(template, { ...base, 'contract.trialMonths': null });
    expect(without.missing).toEqual([]);
    expect(docxText(without.data)).not.toContain('Essai');
    const withTrial = renderDocx(template, {
      ...base,
      'contract.trialMonths': '1 mois',
      'contract.trialEndDate': '31/01/2027',
    });
    expect(docxText(withTrial.data)).toContain('Essai de 1 mois jusqu’au 31/01/2027.');
  });

  it('reports plain fields without a value', () => {
    const res = renderDocx(template, {
      'company.name': 'WCS',
      'employee.fullName': '',
      'contract.endDate': null,
      'contract.trialMonths': '1 mois',
      'contract.trialEndDate': null,
    });
    expect(res.missing).toEqual(['contract.endDate', 'contract.trialEndDate', 'employee.fullName']);
  });

  it('rejects files that are not Word documents, and broken tags', () => {
    expect(() => templateFields(Buffer.from('hello'))).toThrow(TemplateError);
    try {
      templateFields(buildDocx(['{{employee.fullName']));
    } catch (error) {
      expect((error as TemplateError).code).toBe('TEMPLATE_SYNTAX');
    }
  });

  it('formats merge values in the template language', () => {
    const src = sampleSource('WCS', '2026-03-01');
    const fr = mergeValues(src, 'fr');
    expect(fr['employee.civility']).toBe('Madame');
    expect(fr['employee.nationality']).toBe('Guinée');
    expect(fr['contract.startDate']).toBe('01/03/2026');
    expect(fr['contract.durationMonths']).toBe('12 mois');
    const en = mergeValues(src, 'en');
    expect(en['employee.nationality']).toBe('Guinea');
    expect(en['contract.type']).toBe('fixed-term employment contract');
  });
});

describe('uploaded files', () => {
  it('recognises files by their first bytes', () => {
    expect(sniff(Buffer.from('%PDF-1.7'))).toBe('pdf');
    expect(sniff(template)).toBe('docx');
    expect(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    expect(sniff(Buffer.from('MZ\x90\x00'))).toBeNull();
  });

  it('cleans file names and encodes them for downloads', () => {
    expect(uploadName(encodeURIComponent('../../contrat signé.pdf'), 'x')).toBe(
      '.._.._contrat signé.pdf',
    );
    expect(uploadName('%E0%A4%A', 'fallback.pdf')).toBe('fallback.pdf');
    expect(attachment('contrat signé.pdf')).toBe(
      `attachment; filename="contrat sign_.pdf"; filename*=UTF-8''contrat%20sign%C3%A9.pdf`,
    );
  });
});
