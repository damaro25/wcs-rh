import { Role } from '@wcs-rh/shared';
import { FastifyRequest } from 'fastify';

/** The authenticated caller, resolved from the access token and re-checked against the database. */
export interface AuthUser {
  id: string;
  login: string;
  role: Role;
  siteIds: string[];
  employeeId: string | null;
  mustChangePassword: boolean;
}

export type RequestWithUser = FastifyRequest & { user?: AuthUser };
