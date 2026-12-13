import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  AcceptLearningRequestResultDto,
  CreateLearningRequestDto,
  LearningRequestDto,
  LearningRequestListQueryDto,
  LearningRequestPageDto,
  RejectLearningRequestDto,
} from './dto/learning-requests.dto.js';
import { LearningRequestsService } from './learning-requests.service.js';

@ApiTags('Learning requests')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('learning-requests')
export class LearningRequestsController {
  constructor(private readonly requests: LearningRequestsService) {}

  @Post()
  @ApiOperation({
    summary: 'Send a learning request',
    description:
      'Ask a visible student who teaches the skill to teach you at a proposed time. The time is stored in UTC; the time zone is kept for display. At most one pending request per student and skill, and at most 20 pending requests overall.',
  })
  @ApiCreatedResponse({ type: LearningRequestDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Invalid input, CANNOT_REQUEST_SELF, SKILL_NOT_TAUGHT or INVALID_SESSION_TIME',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'STUDENT_NOT_ELIGIBLE',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'RECIPIENT_NOT_AVAILABLE (unknown, hidden or ineligible)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'REQUEST_ALREADY_PENDING, PENDING_REQUEST_LIMIT or SESSION_CONFLICT (your own calendar)',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateLearningRequestDto,
  ): Promise<LearningRequestDto> {
    return this.requests.create(user.id, dto);
  }

  @Get('received')
  @ApiOperation({
    summary: 'Requests you received',
    description: 'Newest first; filter by status.',
  })
  @ApiOkResponse({ type: LearningRequestPageDto })
  received(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LearningRequestListQueryDto,
  ): Promise<LearningRequestPageDto> {
    return this.requests.listReceived(user.id, query);
  }

  @Get('sent')
  @ApiOperation({
    summary: 'Requests you sent',
    description: 'Newest first; filter by status.',
  })
  @ApiOkResponse({ type: LearningRequestPageDto })
  sent(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: LearningRequestListQueryDto,
  ): Promise<LearningRequestPageDto> {
    return this.requests.listSent(user.id, query);
  }

  @Get(':requestId')
  @ApiOperation({ summary: 'One request (participants only)' })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOkResponse({ type: LearningRequestDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description:
      'LEARNING_REQUEST_NOT_FOUND (also for requests of other students)',
  })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId', UuidParamPipe) requestId: string,
  ): Promise<LearningRequestDto> {
    return this.requests.get(user.id, requestId);
  }

  @Patch(':requestId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Accept a received request (books the session)',
    description:
      'Recipient only, while PENDING and before the proposed start. Creates the session in the same transaction after a conflict check for both students.',
  })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOkResponse({ type: AcceptLearningRequestResultDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'NOT_REQUEST_RECIPIENT',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'LEARNING_REQUEST_NOT_FOUND',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'REQUEST_NOT_PENDING, REQUEST_TIME_PASSED, PARTICIPANT_UNAVAILABLE, SESSION_CONFLICT or NOT_ENOUGH_CREDITS',
  })
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId', UuidParamPipe) requestId: string,
  ): Promise<AcceptLearningRequestResultDto> {
    return this.requests.accept(user.id, requestId);
  }

  @Patch(':requestId/reject')
  @ApiOperation({
    summary: 'Reject a received request',
    description: 'Recipient only, while PENDING. Optional short reason.',
  })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOkResponse({ type: LearningRequestDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'NOT_REQUEST_RECIPIENT',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'REQUEST_NOT_PENDING',
  })
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId', UuidParamPipe) requestId: string,
    @Body() dto: RejectLearningRequestDto,
  ): Promise<LearningRequestDto> {
    return this.requests.reject(user.id, requestId, dto);
  }

  @Patch(':requestId/cancel')
  @ApiOperation({
    summary: 'Cancel a request you sent',
    description: 'Requester only, while PENDING.',
  })
  @ApiParam({ name: 'requestId', format: 'uuid' })
  @ApiOkResponse({ type: LearningRequestDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'NOT_REQUEST_REQUESTER',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'REQUEST_NOT_PENDING',
  })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('requestId', UuidParamPipe) requestId: string,
  ): Promise<LearningRequestDto> {
    return this.requests.cancel(user.id, requestId);
  }
}
