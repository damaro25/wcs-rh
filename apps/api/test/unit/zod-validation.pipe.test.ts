import { BadRequestException } from '@nestjs/common';
import { loginRequestSchema } from '@wcs-rh/shared';
import { describe, expect, it } from 'vitest';
import { ZodValidationPipe } from '../../src/common/zod/zod-validation.pipe';

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(loginRequestSchema);

  it('returns parsed data', () => {
    expect(pipe.transform({ login: '  drh ', password: 'x' })).toEqual({
      login: 'drh',
      password: 'x',
    });
  });

  it('throws a 400 listing the invalid fields', () => {
    try {
      pipe.transform({ login: '' });
      expect.fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as { issues: { path: string }[] };
      expect(body.issues.map((i) => i.path).sort()).toEqual(['login', 'password']);
    }
  });
});
