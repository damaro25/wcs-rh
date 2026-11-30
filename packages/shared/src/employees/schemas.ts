import { z } from 'zod';
import { paginationQuerySchema } from '../common/pagination';

export const POPULATIONS = ['PERMANENT', 'FIXED_TERM', 'DAILY'] as const;
export type Population = (typeof POPULATIONS)[number];

export const EMPLOYEE_STATUSES = ['ACTIVE', 'EXITED', 'ARCHIVED'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const CONTRACT_TYPES = ['CDI', 'CDD', 'DAILY'] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

/** Nationality groups used by dashboards (Guinean, Chinese, other expatriates). */
export function nationalityGroup(iso2: string): 'GN' | 'CN' | 'OTHER' {
  if (iso2 === 'GN') return 'GN';
  if (iso2 === 'CN') return 'CN';
  return 'OTHER';
}

export const listEmployeesQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  siteId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  population: z.enum(POPULATIONS).optional(),
  nationality: z
    .string()
    .length(2)
    .transform((v) => v.toUpperCase())
    .optional(),
  status: z.enum(EMPLOYEE_STATUSES).optional(),
});
export type ListEmployeesQuery = z.infer<typeof listEmployeesQuerySchema>;

export interface EmployeeSummary {
  id: string;
  employeeNumber: string;
  lastName: string;
  firstNames: string;
  nationality: string;
  population: Population;
  status: EmployeeStatus;
  hireDate: string;
  site: { id: string; code: string; name: string };
  department: { id: string; name: string } | null;
  position: { id: string; title: string } | null;
}

export interface EmployeeDetail extends EmployeeSummary {
  birthDate: string;
  gender: 'F' | 'M';
  phone: string | null;
  email: string | null;
  managerId: string | null;
  /** Only present when the caller holds employee.salary:read. */
  baseSalary?: { amount: number; currency: 'GNF' | 'USD' } | null;
  rowVersion: string;
  updatedAt: string;
}
