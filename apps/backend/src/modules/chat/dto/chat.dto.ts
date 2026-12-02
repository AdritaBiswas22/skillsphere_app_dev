import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';
import { ParticipantDto } from '../../sessions/dto/booking-common.dto.js';
import { DEFAULT_CHAT_LIMITS } from '../chat.constants.js';

const MAX_LENGTH = DEFAULT_CHAT_LIMITS.maxMessageLength;
const PAGE_SIZE = DEFAULT_CHAT_LIMITS.historyPageSize;
const MAX_INT = 2_147_483_647;

/** Any character except control characters; line breaks and tabs are allowed. */
const MESSAGE_CHARS = /^(?:[^\p{Cc}]|[\n\t])*$/u;

/** Normalises line endings and trims the ends. Inner spacing and line breaks are kept as typed. */
export function normalizeMessageBody(value: unknown): unknown {
  return typeof value === 'string'
    ? value.replace(/\r\n?/gu, '\n').trim()
    : value;
}

/** Length in Unicode code points, the unit PostgreSQL VARCHAR(n) counts (an emoji is 1, not 2). */
export function codePointLength(value: string): number {
  let length = 0;
  for (const _ of value) length += 1;
  return length;
}

function MaxCodePoints(max: number, options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'maxCodePoints',
      target: object.constructor,
      propertyName,
      constraints: [max],
      options: {
        message: `${propertyName} must be at most ${max} characters`,
        ...options,
      },
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' || codePointLength(value) <= max,
      },
    });
}

const LowerCase = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  );

// ─────────────────────────────── requests ───────────────────────────────

export class OpenConversationDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'The other student. Allowed when you are linked by a pending or accepted learning request, or a scheduled or completed session. An existing conversation is always returned.',
  })
  @LowerCase()
  @IsUUID('all', { message: 'participantId must be a UUID' })
  participantId!: string;
}

/** The message itself: shared by POST /conversations/:id/messages and the message:send socket event. */
export class MessageInputDto {
  @ApiProperty({
    example: 'Hi! Does Thursday at 5pm still work for you?',
    maxLength: MAX_LENGTH,
    description: `Plain text, 1-${MAX_LENGTH} characters after trimming. Line breaks are kept; other control characters are rejected.`,
  })
  @Transform(({ value }: { value: unknown }) => normalizeMessageBody(value))
  @IsString({ message: 'body must be text' })
  @IsNotEmpty({ message: 'body must not be blank' })
  @MaxCodePoints(MAX_LENGTH)
  @Matches(MESSAGE_CHARS, {
    message: 'body must not contain control characters',
  })
  body!: string;

  @ApiProperty({
    format: 'uuid',
    description:
      'A UUID the app generates once per message. Sending again with the same id (e.g. after a reconnect) returns the stored message instead of creating a duplicate.',
  })
  @LowerCase()
  @IsUUID('all', { message: 'clientMessageId must be a UUID' })
  clientMessageId!: string;
}

/** Socket message:send payload. */
export class SendMessageEventDto extends MessageInputDto {
  @LowerCase()
  @IsUUID('all', { message: 'conversationId must be a UUID' })
  conversationId!: string;
}

export class MarkReadDto {
  @ApiProperty({
    minimum: 0,
    description:
      'I have read every message up to this sequence number. Values above the latest message are capped at it; watermarks never move backwards.',
  })
  @Type(() => Number)
  @IsInt({ message: 'seq must be a whole number' })
  @Min(0)
  @Max(MAX_INT)
  seq!: number;
}

/** Socket conversation:read payload. */
export class MarkReadEventDto extends MarkReadDto {
  @LowerCase()
  @IsUUID('all', { message: 'conversationId must be a UUID' })
  conversationId!: string;
}

export class MessageHistoryQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    description:
      'Older history: messages with seq < beforeSeq (newest page first). Cannot be combined with afterSeq.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_INT)
  beforeSeq?: number;

  @ApiPropertyOptional({
    minimum: 0,
    description:
      'Catch-up after a reconnect: messages with seq > afterSeq, oldest first. Repeat with the last seq while hasMore is true.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_INT)
  afterSeq?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: PAGE_SIZE, default: PAGE_SIZE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_SIZE)
  limit: number = PAGE_SIZE;
}

export class ConversationListQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 50, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize = 20;
}

// ─────────────────────────────── responses ───────────────────────────────

export const MESSAGE_STATUSES = ['SENT', 'SEEN'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export class MessageDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) conversationId!: string;
  @ApiProperty({
    description: 'Position in the conversation: 1, 2, 3 ... (gap-free).',
  })
  seq!: number;
  @ApiProperty({ format: 'uuid' }) senderId!: string;
  @ApiProperty() body!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'Only on your own messages.',
  })
  clientMessageId!: string | null;
  @ApiProperty({
    format: 'date-time',
    description: 'Server time when the message was stored.',
  })
  createdAt!: string;
  @ApiProperty({
    enum: MESSAGE_STATUSES,
    nullable: true,
    description:
      'Only on your own messages: SEEN once the other student has read it, otherwise SENT.',
  })
  status!: MessageStatus | null;
}

export class ConversationDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    type: ParticipantDto,
    description: 'The other student (public card only).',
  })
  participant!: ParticipantDto;
  @ApiProperty({
    description: 'Sequence number of the latest message (0 = none yet).',
  })
  lastSeq!: number;
  @ApiProperty({ type: MessageDto, nullable: true })
  lastMessage!: MessageDto | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  lastMessageAt!: string | null;
  @ApiProperty({
    description: 'Messages from the other student you have not read yet.',
  })
  unreadCount!: number;
  @ApiProperty() myLastReadSeq!: number;
  @ApiProperty({
    description:
      'Your messages up to this seq have been seen by the other student.',
  })
  otherLastReadSeq!: number;
  @ApiProperty({
    description:
      'False when you are no longer linked by a request or session (history stays readable).',
  })
  canSend!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export class ConversationPageDto {
  @ApiProperty({ type: [ConversationDto] }) items!: ConversationDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() total!: number;
  @ApiProperty() totalPages!: number;
}

export class MessagePageDto {
  @ApiProperty({
    type: [MessageDto],
    description: 'Always oldest first (ascending seq).',
  })
  items!: MessageDto[];
  @ApiProperty({
    description:
      'More messages exist in the direction you asked for (older for latest/beforeSeq, newer for afterSeq).',
  })
  hasMore!: boolean;
  @ApiProperty() lastSeq!: number;
  @ApiProperty() myLastReadSeq!: number;
  @ApiProperty() otherLastReadSeq!: number;
  @ApiProperty() canSend!: boolean;
}

export class SendMessageResultDto {
  @ApiProperty({ type: MessageDto }) message!: MessageDto;
  @ApiProperty({
    description:
      'True when this clientMessageId was already stored: the original message is returned and nothing new is created.',
  })
  duplicate!: boolean;
}

export class ReadStateDto {
  @ApiProperty({ format: 'uuid' }) conversationId!: string;
  @ApiProperty() lastReadSeq!: number;
  @ApiProperty() lastSeq!: number;
  @ApiProperty() unreadCount!: number;
}

export class UnreadSummaryDto {
  @ApiProperty({
    description: 'Conversations with at least one unread message.',
  })
  conversations!: number;
  @ApiProperty({ description: 'Unread messages across all conversations.' })
  messages!: number;
}
