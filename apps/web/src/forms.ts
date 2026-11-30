import type { TFunction } from 'i18next';
import type { ZodError } from 'zod';
import { ApiError } from './api';

/** Turns validation issues (from the shared Zod schemas or from the API) into one message per field. */
export function fieldErrors(
  issues: ZodError['issues'] | Array<{ path: string; message: string; code?: string }>,
  t: TFunction,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const path = Array.isArray(issue.path) ? issue.path.join('.') : issue.path;
    if (out[path]) continue;
    out[path] = t(messageKey(issue));
  }
  return out;
}

function messageKey(issue: {
  message: string;
  code?: string;
  validation?: unknown;
  minimum?: unknown;
  type?: unknown;
  received?: unknown;
}): string {
  if (issue.message.includes('.') && !issue.message.includes(' ')) return issue.message;
  if (issue.code === 'too_small' && issue.minimum === 1) return 'errors.required';
  if (issue.code === 'invalid_type') return 'errors.required';
  if (issue.code === 'invalid_enum_value' && issue.received === '') return 'errors.required';
  if (issue.code === 'invalid_string' && issue.validation === 'email') return 'errors.invalidEmail';
  return 'errors.fieldInvalid';
}

/** Field errors sent back by the API (400 VALIDATION_ERROR or INVALID_REFERENCE). */
export function apiFieldErrors(error: unknown, t: TFunction): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  if (Array.isArray(error.details.issues))
    return fieldErrors(error.details.issues as Array<{ path: string; message: string }>, t);
  if (typeof error.details.field === 'string')
    return { [error.details.field]: t(error.messageKey) };
  return {};
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
