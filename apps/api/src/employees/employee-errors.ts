import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

/** Errors of the employee module. `message` is always an i18n key the interface translates. */
export const EmployeeErrors = {
  notFound: () => new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' }),
  versionConflict: (current: unknown) =>
    new ConflictException({
      code: 'VERSION_CONFLICT',
      message: 'employees.errors.versionConflict',
      current,
    }),
  duplicateNumber: (candidates: unknown) =>
    new ConflictException({
      code: 'DUPLICATE_NUMBER',
      message: 'employees.errors.duplicateNumber',
      candidates,
    }),
  possibleDuplicate: (candidates: unknown) =>
    new ConflictException({
      code: 'POSSIBLE_DUPLICATE',
      message: 'employees.errors.possibleDuplicate',
      candidates,
    }),
  invalidReference: (field: string) =>
    new BadRequestException({
      code: 'INVALID_REFERENCE',
      message: `employees.errors.invalidReference`,
      field,
    }),
  notActive: () =>
    new ConflictException({ code: 'NOT_ACTIVE', message: 'employees.errors.notActive' }),
  notExited: () =>
    new ConflictException({ code: 'NOT_EXITED', message: 'employees.errors.notExited' }),
  dateInFuture: () =>
    new BadRequestException({ code: 'DATE_IN_FUTURE', message: 'employees.errors.dateInFuture' }),
  dateBeforeHire: () =>
    new BadRequestException({
      code: 'DATE_BEFORE_HIRE',
      message: 'employees.errors.dateBeforeHire',
    }),
  noChange: () =>
    new BadRequestException({ code: 'NO_CHANGE', message: 'employees.errors.noChange' }),
  salaryForbidden: () => new ForbiddenException({ code: 'FORBIDDEN', message: 'errors.forbidden' }),
  managerCycle: () =>
    new BadRequestException({ code: 'MANAGER_CYCLE', message: 'employees.errors.managerCycle' }),
};
