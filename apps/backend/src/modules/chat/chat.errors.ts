import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { ChatErrorCode } from './chat.constants.js';

/** 429 that also says when the next message is allowed (shown in socket errors). */
export class ChatRateLimitedException extends HttpException {
  constructor(readonly retryAfterMs: number) {
    super(
      {
        message: `Too many messages. Try again in ${Math.ceil(retryAfterMs / 1000)} s.`,
        code: ChatErrorCode.RATE_LIMITED,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export const ChatErrors = {
  /** Also for conversations of other students, so ids can't be probed. */
  conversationNotFound: () =>
    new NotFoundException({
      message: 'Conversation not found.',
      code: ChatErrorCode.CONVERSATION_NOT_FOUND,
    }),
  notAllowed: () =>
    new ForbiddenException({
      message:
        'You can chat with a student once you share a pending or accepted learning request, or a scheduled or completed session.',
      code: ChatErrorCode.CHAT_NOT_ALLOWED,
    }),
  self: () =>
    new BadRequestException({
      message: 'You cannot start a conversation with yourself.',
      code: ChatErrorCode.CANNOT_CHAT_WITH_SELF,
    }),
  readOnly: () =>
    new ForbiddenException({
      message:
        'This conversation is read-only: you no longer share an active learning request or session.',
      code: ChatErrorCode.CONVERSATION_READ_ONLY,
    }),
  clientIdConflict: () =>
    new ConflictException({
      message:
        'This clientMessageId was already used for a message in another conversation. Generate a new id for each message.',
      code: ChatErrorCode.CLIENT_MESSAGE_ID_CONFLICT,
    }),
  blank: () =>
    new BadRequestException({
      message: 'A message must contain some text.',
      code: ChatErrorCode.MESSAGE_BLANK,
    }),
  historyQuery: () =>
    new BadRequestException({
      message: 'Use either beforeSeq or afterSeq, not both.',
      code: ChatErrorCode.INVALID_HISTORY_QUERY,
    }),
};

/** All text PostgreSQL / Prisma attached to a database error (for constraint names). */
function errorText(error: unknown): string {
  const e = error as {
    message?: unknown;
    meta?: { message?: unknown; driverAdapterError?: { cause?: unknown } };
    cause?: unknown;
  };
  return [
    e?.message,
    e?.meta?.message,
    e?.meta?.driverAdapterError?.cause,
    e?.cause,
  ]
    .map((part) =>
      typeof part === 'string' ? part : part ? JSON.stringify(part) : '',
    )
    .join(' ');
}

/** Did the database reject the statement because of this named constraint or trigger rule? */
export function violatesConstraint(
  error: unknown,
  constraint: string,
): boolean {
  return errorText(error).includes(constraint);
}
