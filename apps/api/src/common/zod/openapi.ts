import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { ZodObject, ZodRawShape, ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/** Documents a Zod schema in OpenAPI without duplicating it as a DTO class. */
export function toOpenApiSchema(schema: ZodTypeAny): Record<string, unknown> {
  const json = zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return json;
}

export function ApiZodBody(schema: ZodTypeAny): MethodDecorator {
  return applyDecorators(ApiBody({ schema: toOpenApiSchema(schema) }));
}

export function ApiZodQuery(schema: ZodObject<ZodRawShape>): MethodDecorator {
  const decorators = Object.entries(schema.shape).map(([name, field]) =>
    ApiQuery({
      name,
      required: !(field as ZodTypeAny).isOptional(),
      schema: toOpenApiSchema(field as ZodTypeAny),
    }),
  );
  return applyDecorators(...decorators);
}
