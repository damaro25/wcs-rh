import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ZodType, ZodTypeDef } from 'zod';

/** Validates and parses a request part with a Zod schema from @wcs-rh/shared. */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T, ZodTypeDef, unknown>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'errors.validation',
        issues: result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
          code: i.code,
          ...('minimum' in i ? { minimum: i.minimum } : {}),
          ...('validation' in i ? { validation: i.validation } : {}),
        })),
      });
    }
    return result.data;
  }
}
