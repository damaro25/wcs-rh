import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { RuleViolation } from '@wcs-rh/shared';

/** Errors of the contracts module. `message` is always an i18n key the interface translates. */
export const ContractErrors = {
  notFound: () => new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' }),
  versionConflict: () =>
    new ConflictException({
      code: 'VERSION_CONFLICT',
      message: 'employees.errors.versionConflict',
    }),
  wrongStatus: (status: string) =>
    new ConflictException({
      code: 'WRONG_STATUS',
      message: 'contracts.errors.wrongStatus',
      status,
    }),
  ruleViolation: (violations: RuleViolation[], canOverride: boolean) =>
    new UnprocessableEntityException({
      code: 'RULE_VIOLATION',
      message: canOverride
        ? 'contracts.errors.ruleViolationOverride'
        : 'contracts.errors.ruleViolation',
      violations,
      canOverride,
    }),
  noRule: (domain: string) =>
    new UnprocessableEntityException({
      code: 'NO_RULE',
      message: 'contracts.errors.noRule',
      domain,
    }),
  overlap: () => new ConflictException({ code: 'OVERLAP', message: 'contracts.errors.overlap' }),
  employeeNotActive: () =>
    new ConflictException({ code: 'NOT_ACTIVE', message: 'employees.errors.notActive' }),
  startBeforeHire: () =>
    new BadRequestException({
      code: 'DATE_BEFORE_HIRE',
      message: 'employees.errors.dateBeforeHire',
    }),
  missingFields: (fields: string[]) =>
    new UnprocessableEntityException({
      code: 'MISSING_FIELDS',
      message: 'contracts.errors.missingFields',
      fields,
    }),
  templateMismatch: () =>
    new BadRequestException({
      code: 'TEMPLATE_MISMATCH',
      message: 'contracts.errors.templateMismatch',
    }),
  templateNotPublished: () =>
    new ConflictException({
      code: 'NOT_PUBLISHED',
      message: 'contracts.errors.templateNotPublished',
    }),
  invalidTemplate: (code: string, details: string[]) =>
    new BadRequestException({ code, message: `contracts.errors.${code}`, details }),
  unknownFields: (fields: string[]) =>
    new BadRequestException({
      code: 'UNKNOWN_FIELDS',
      message: 'contracts.errors.unknownFields',
      fields,
    }),
  duplicateTemplate: () =>
    new ConflictException({ code: 'DUPLICATE', message: 'errors.duplicate' }),
  invalidFile: () =>
    new BadRequestException({ code: 'INVALID_FILE', message: 'contracts.errors.invalidFile' }),
  noDocument: () =>
    new NotFoundException({ code: 'NO_DOCUMENT', message: 'contracts.errors.noDocument' }),
  invalidParams: (details: string[]) =>
    new BadRequestException({
      code: 'INVALID_PARAMS',
      message: 'contracts.errors.invalidRuleParams',
      details,
    }),
  ruleExists: () =>
    new ConflictException({ code: 'DUPLICATE', message: 'contracts.errors.ruleExists' }),
  alreadyValidated: () =>
    new ConflictException({
      code: 'ALREADY_VALIDATED',
      message: 'contracts.errors.alreadyValidated',
    }),
  decisionNotAllowed: () =>
    new ConflictException({
      code: 'DECISION_NOT_ALLOWED',
      message: 'contracts.errors.decisionNotAllowed',
    }),
  alreadyDecided: () =>
    new ConflictException({
      code: 'ALREADY_DECIDED',
      message: 'contracts.errors.alreadyDecided',
    }),
  salaryForbidden: () => new ForbiddenException({ code: 'FORBIDDEN', message: 'errors.forbidden' }),
};
