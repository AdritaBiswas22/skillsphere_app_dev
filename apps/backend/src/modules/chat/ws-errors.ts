import {
  BadRequestException,
  HttpException,
  type Logger,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import { ChatErrorCode } from './chat.constants.js';
import { ChatRateLimitedException } from './chat.errors.js';

/** The `error` of a failed socket acknowledgement. Same fields as REST error bodies. */
export interface ChatSocketError {
  statusCode: number;
  code: string;
  message: string | string[];
  /** Only for RATE_LIMITED. */
  retryAfterMs?: number;
}

const DEFAULT_CODES: Record<number, string> = {
  400: ChatErrorCode.VALIDATION_FAILED,
  401: 'AUTH_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: ChatErrorCode.RATE_LIMITED,
};

/**
 * Turns any error into a safe socket error. Expected errors keep their message
 * and code; anything unexpected becomes a generic INTERNAL_ERROR (the real
 * cause and stack trace are only logged on the server).
 */
export function toSocketError(error: unknown, logger: Logger): ChatSocketError {
  if (error instanceof HttpException) {
    const statusCode = error.getStatus();
    const body = error.getResponse();
    const fields = (typeof body === 'object' && body !== null ? body : {}) as {
      message?: string | string[];
      code?: unknown;
    };
    return {
      statusCode,
      code:
        typeof fields.code === 'string'
          ? fields.code
          : (DEFAULT_CODES[statusCode] ?? 'ERROR'),
      message:
        fields.message ?? (typeof body === 'string' ? body : error.message),
      ...(error instanceof ChatRateLimitedException
        ? { retryAfterMs: error.retryAfterMs }
        : {}),
    };
  }
  logger.error(
    `Unexpected chat error: ${(error as Error)?.message ?? String(error)}`,
    (error as Error)?.stack,
  );
  return {
    statusCode: 500,
    code: ChatErrorCode.INTERNAL_ERROR,
    message: 'Something went wrong. Please try again.',
  };
}

function messagesOf(errors: ValidationError[]): string[] {
  return errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...messagesOf(e.children ?? []),
  ]);
}

/**
 * Validates a socket event payload with the same DTO rules (and the same
 * whitelist / forbid-unknown-fields settings) as the REST ValidationPipe.
 */
export async function validatePayload<T extends object>(
  dto: new () => T,
  payload: unknown,
): Promise<T> {
  if (
    payload === null ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new BadRequestException({
      message: 'The event payload must be a JSON object.',
      code: ChatErrorCode.VALIDATION_FAILED,
    });
  }
  const instance = plainToInstance(dto, payload);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) {
    throw new BadRequestException({
      message: messagesOf(errors),
      code: ChatErrorCode.VALIDATION_FAILED,
    });
  }
  return instance;
}
