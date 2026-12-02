import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { ChatService } from './chat.service.js';
import {
  ConversationDto,
  ConversationListQueryDto,
  ConversationPageDto,
  MarkReadDto,
  MessageHistoryQueryDto,
  MessageInputDto,
  MessagePageDto,
  OpenConversationDto,
  ReadStateDto,
  SendMessageResultDto,
  UnreadSummaryDto,
} from './dto/chat.dto.js';

/**
 * Conversations between linked students. Real-time delivery uses the
 * Socket.IO namespace /chat (see the "Chat" tag description and
 * docs/CHAT_API.md); these endpoints load lists and history, recover after a
 * reconnect, and offer the same send/read actions over plain HTTP.
 */
@ApiTags('Chat')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('conversations')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  @ApiOperation({
    summary: 'My conversations',
    description:
      'Conversations with at least one message, most recent first, each with the other student’s public card, the last message and my unread count.',
  })
  @ApiOkResponse({ type: ConversationPageDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid query',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ConversationListQueryDto,
  ): Promise<ConversationPageDto> {
    return this.chat.listConversations(user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread totals (for badges)' })
  @ApiOkResponse({ type: UnreadSummaryDto })
  unread(@CurrentUser() user: AuthenticatedUser): Promise<UnreadSummaryDto> {
    return this.chat.unreadSummary(user.id);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Open (or get) the conversation with a student',
    description:
      'Returns the single conversation of the pair, creating it on first use. Creating requires a pending/accepted learning request or a scheduled/completed session between you. An existing conversation is always returned (canSend=false when the link has ended).',
  })
  @ApiOkResponse({ type: ConversationDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid body, or CANNOT_CHAT_WITH_SELF',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'CHAT_NOT_ALLOWED (unknown, unrelated or unavailable student)',
  })
  open(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: OpenConversationDto,
  ): Promise<ConversationDto> {
    return this.chat.openConversation(user.id, body.participantId);
  }

  @Get(':conversationId')
  @ApiOperation({ summary: 'One conversation' })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOkResponse({ type: ConversationDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description:
      'CONVERSATION_NOT_FOUND (also for conversations of other students)',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', UuidParamPipe) conversationId: string,
  ): Promise<ConversationDto> {
    return this.chat.getConversation(user.id, conversationId);
  }

  @Get(':conversationId/messages')
  @ApiOperation({
    summary: 'Message history',
    description:
      'Up to 30 messages, always oldest first. No cursor = latest page; beforeSeq = older page; afterSeq = newer messages (use after a reconnect, repeat while hasMore).',
  })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOkResponse({ type: MessagePageDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Invalid query, or INVALID_HISTORY_QUERY (beforeSeq and afterSeq together)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'CONVERSATION_NOT_FOUND',
  })
  messages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', UuidParamPipe) conversationId: string,
    @Query() query: MessageHistoryQueryDto,
  ): Promise<MessagePageDto> {
    return this.chat.listMessages(user.id, conversationId, query);
  }

  @Post(':conversationId/messages')
  @ApiOperation({
    summary:
      'Send a message (HTTP alternative to the message:send socket event)',
    description:
      'Same rules as the socket event: you must still be linked to the other student, 1-2000 characters, max 20 messages per 10 seconds. Re-sending a clientMessageId returns the stored message with duplicate=true.',
  })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiCreatedResponse({ type: SendMessageResultDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Invalid body (blank, too long, control characters, bad clientMessageId)',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description:
      'CONVERSATION_READ_ONLY (no active request or session any more)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'CONVERSATION_NOT_FOUND',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'CLIENT_MESSAGE_ID_CONFLICT (id already used in another conversation)',
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'RATE_LIMITED',
  })
  send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', UuidParamPipe) conversationId: string,
    @Body() body: MessageInputDto,
  ): Promise<SendMessageResultDto> {
    return this.chat.sendMessage(user.id, {
      conversationId,
      body: body.body,
      clientMessageId: body.clientMessageId,
    });
  }

  @Post(':conversationId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark messages as read',
    description:
      'Moves your read watermark forward to seq (capped at the latest message). It never moves backwards. The other student receives a conversation:read socket event.',
  })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOkResponse({ type: ReadStateDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'CONVERSATION_NOT_FOUND',
  })
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('conversationId', UuidParamPipe) conversationId: string,
    @Body() body: MarkReadDto,
  ): Promise<ReadStateDto> {
    return this.chat.markRead(user.id, conversationId, body.seq);
  }
}
