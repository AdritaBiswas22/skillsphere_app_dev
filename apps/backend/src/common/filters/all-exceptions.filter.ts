import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { Request } from 'express';
import { STATUS_CODES } from 'node:http';

/** The JSON shape of every error response from the API. */
export interface ErrorResponseBody {
  statusCode: number;
  error: string;
  /** Optional machine-readable reason, e.g. "EMAIL_NOT_VERIFIED". */
  code?: string;
  message: string | string[];
  path: string;
  timestamp: string;
}

/**
 * Catches every exception and returns a consistent JSON body:
 *   { statusCode, error, code?, message, path, timestamp }
 *
 * - Expected errors (HttpException: 400, 401, 404 ...) keep their message,
 *   e.g. the list of validation problems, and their optional `code`.
 * - Rate-limit errors (429) get code RATE_LIMITED.
 * - Unexpected errors become a generic 500. The real cause is logged with
 *   its stack trace, but never sent to the client.
 * - The path never includes the query string, so tokens in URLs can't leak into logs.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.adapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();

    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    let message: string | string[] = 'Internal server error';
    let error = 'Internal Server Error';
    let code: string | undefined;

    if (exception instanceof HttpException) {
      const res = exception.getResponse();
      // Standard HTTP status text, e.g. 401 -> "Unauthorized".
      const statusText = STATUS_CODES[statusCode] ?? exception.name;
      if (typeof res === 'string') {
        message = res;
        error = statusText;
      } else {
        const body = res as {
          message?: string | string[];
          error?: string;
          code?: unknown;
        };
        message = body.message ?? exception.message;
        error = body.error ?? statusText;
        if (typeof body.code === 'string') code = body.code;
      }
    }

    if (statusCode === HttpStatus.TOO_MANY_REQUESTS) {
      code ??= 'RATE_LIMITED';
    }

    const path = request.originalUrl.split('?')[0];

    if (statusCode >= 500) {
      const stack =
        exception instanceof Error ? exception.stack : String(exception);
      this.logger.error(`${request.method} ${path} -> ${statusCode}`, stack);
    }

    const body: ErrorResponseBody = {
      statusCode,
      error,
      ...(code ? { code } : {}),
      message,
      path,
      timestamp: new Date().toISOString(),
    };
    httpAdapter.reply(ctx.getResponse(), body, statusCode);
  }
}
