/**
 * Merge fields a Word template may use, written {{employee.lastName}} in the document (CT-01).
 * Anything else is refused when the template is uploaded, so a typo never reaches a contract.
 */
export const MERGE_FIELDS = [
  'company.name',
  'today',
  'employee.employeeNumber',
  'employee.civility',
  'employee.lastName',
  'employee.firstNames',
  'employee.fullName',
  'employee.birthDate',
  'employee.nationality',
  'employee.idNumber',
  'employee.phone',
  'site.name',
  'department.name',
  'position.title',
  'position.category',
  'contract.number',
  'contract.type',
  'contract.startDate',
  'contract.endDate',
  'contract.durationMonths',
  'contract.trialMonths',
  'contract.trialEndDate',
  'contract.salary',
  'contract.currency',
  'amendment.number',
  'amendment.effectiveDate',
  'amendment.description',
  'amendment.salary',
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/** Fields that only make sense in an amendment template. */
export const AMENDMENT_ONLY_FIELDS: readonly MergeField[] = [
  'amendment.number',
  'amendment.effectiveDate',
  'amendment.description',
  'amendment.salary',
];

export function isMergeField(name: string): name is MergeField {
  return (MERGE_FIELDS as readonly string[]).includes(name);
}
