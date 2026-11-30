import { z } from 'zod';
import { ROLES } from '../rbac/roles';
import { SUPPORTED_LOCALES } from '../common/locale';

export const PASSWORD_MIN_LENGTH = 10;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_DAYS = 7;
/** A desktop may authenticate offline for this many days after its last online login. */
export const OFFLINE_LOGIN_MAX_DAYS = 7;

export const loginRequestSchema = z.object({
  login: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, { message: 'auth.passwordRules.tooShort' })
  .max(256)
  .regex(/[A-Za-z]/, { message: 'auth.passwordRules.needsLetter' })
  .regex(/[0-9]/, { message: 'auth.passwordRules.needsDigit' });

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: passwordSchema,
  })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'auth.passwordRules.mustDiffer',
    path: ['newPassword'],
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

export const refreshRequestSchema = z.object({
  /** Desktop clients send the refresh token in the body; web clients use an HttpOnly cookie. */
  refreshToken: z.string().min(20).optional(),
});
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

export const sessionUserSchema = z.object({
  id: z.string().uuid(),
  login: z.string(),
  displayName: z.string(),
  role: z.enum(ROLES),
  siteIds: z.array(z.string().uuid()),
  employeeId: z.string().uuid().nullable(),
  locale: z.enum(SUPPORTED_LOCALES),
  mustChangePassword: z.boolean(),
  permissions: z.array(z.string()),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: SessionUser;
  /** Only returned to desktop clients (header X-Client-Type: desktop). */
  refreshToken?: string;
}

/** Claims carried by the access token. Kept small: permissions are derived from the role. */
export interface AccessTokenClaims {
  sub: string;
  role: (typeof ROLES)[number];
  sites: string[];
  emp: string | null;
  /** Incremented when the account is disabled or its role changes, to invalidate old tokens. */
  ver: number;
}
