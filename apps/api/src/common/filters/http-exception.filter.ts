import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Uniform error body: { statusCode, code, message, issues? }.
 * `message` is an i18n key when the client can translate it; internal details are never leaked.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const request = host.switchToHttp().getRequest<FastifyRequest>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'object' && body !== null
          ? { statusCode: status, code: defaultCode(status), ...(body as Record<string, unknown>) }
          : { statusCode: status, code: defaultCode(status), message: body };
      void reply.status(status).send(payload);
      return;
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        void reply.status(HttpStatus.CONFLICT).send({
          statusCode: HttpStatus.CONFLICT,
          code: 'UNIQUE_CONSTRAINT',
          message: 'errors.duplicate',
          fields: exception.meta?.target,
        });
        return;
      }
      if (exception.code === 'P2025') {
        void reply
          .status(HttpStatus.NOT_FOUND)
          .send({ statusCode: 404, code: 'NOT_FOUND', message: 'errors.notFound' });
        return;
      }
    }

    this.logger.error({ err: exception, url: request.url }, 'Unhandled error');
    void reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'errors.unexpected',
    });
  }
}

function defaultCode(status: number): string {
  switch (status) {
    case 400:
      return 'BAD_REQUEST';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 423:
      return 'LOCKED';
    case 429:
      return 'TOO_MANY_REQUESTS';
    default:
      return 'ERROR';
  }
}
