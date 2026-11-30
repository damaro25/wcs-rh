import { z } from 'zod';
import { ROLES } from '../rbac/roles';
import { SUPPORTED_LOCALES } from '../common/locale';
import { paginationQuerySchema } from '../common/pagination';
import { passwordSchema } from './schemas';

export const createUserRequestSchema = z.object({
  login: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(254)
    .regex(/^[a-z0-9._@-]+$/, { message: 'user.login.invalid' }),
  email: z.string().trim().toLowerCase().email().optional(),
  displayName: z.string().trim().min(2).max(120),
  role: z.enum(ROLES),
  siteIds: z.array(z.string().uuid()).default([]),
  employeeId: z.string().uuid().nullable().default(null),
  locale: z.enum(SUPPORTED_LOCALES).default('fr'),
  temporaryPassword: passwordSchema,
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email().nullable(),
    role: z.enum(ROLES),
    siteIds: z.array(z.string().uuid()),
    employeeId: z.string().uuid().nullable(),
    locale: z.enum(SUPPORTED_LOCALES),
    isActive: z.boolean(),
  })
  .partial();
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

export const resetPasswordRequestSchema = z.object({ temporaryPassword: passwordSchema });
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const listUsersQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

export interface UserSummary {
  id: string;
  login: string;
  email: string | null;
  displayName: string;
  role: (typeof ROLES)[number];
  siteIds: string[];
  employeeId: string | null;
  locale: (typeof SUPPORTED_LOCALES)[number];
  isActive: boolean;
  lastLoginAt: string | null;
}

/** Roles that must be attached to at least one site. */
export const SITE_BOUND_ROLES: ReadonlyArray<(typeof ROLES)[number]> = ['SITE_HR'];
/** Roles that must be linked to an employee record. */
export const EMPLOYEE_BOUND_ROLES: ReadonlyArray<(typeof ROLES)[number]> = ['MANAGER', 'EMPLOYEE'];
