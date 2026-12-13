import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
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
  CancelSessionDto,
  ReportProblemDto,
  RescheduleProposalDto,
  SessionDto,
  SessionListQueryDto,
  SessionPageDto,
} from './dto/sessions.dto.js';
import { SessionsService } from './sessions.service.js';

/**
 * Sessions are created by accepting a learning request (no POST here).
 * All endpoints are for the two participants only.
 */
@ApiTags('Sessions')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@ApiNotFoundResponse({
  type: ErrorResponseDto,
  description: 'SESSION_NOT_FOUND (also for sessions of other students)',
})
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  @ApiOperation({
    summary: 'My sessions',
    description: 'view=upcoming (default), completed, cancelled or all.',
  })
  @ApiOkResponse({ type: SessionPageDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid query',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: SessionListQueryDto,
  ): Promise<SessionPageDto> {
    return this.sessions.list(user.id, query);
  }

  @Get(':sessionId')
  @ApiOperation({ summary: 'One session' })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<SessionDto> {
    return this.sessions.get(user.id, sessionId);
  }

  @Patch(':sessionId/reschedule')
  @ApiOperation({
    summary: 'Propose a new time',
    description:
      'The booking keeps its current time until the other participant accepts. Only before the session starts; replaces your own earlier proposal.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid input, INVALID_SESSION_TIME or SAME_TIME',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'SESSION_NOT_SCHEDULED, SESSION_ALREADY_STARTED, RESCHEDULE_PENDING_FROM_OTHER or SESSION_CONFLICT',
  })
  propose(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
    @Body() dto: RescheduleProposalDto,
  ): Promise<SessionDto> {
    return this.sessions.proposeReschedule(user.id, sessionId, dto);
  }

  @Patch(':sessionId/reschedule/accept')
  @ApiOperation({
    summary: "Accept the other participant's proposed time",
    description: 'Re-checks conflicts for both students in a transaction.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'NOT_PROPOSAL_RECIPIENT (you proposed it)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'NO_RESCHEDULE_PROPOSAL, SESSION_ALREADY_STARTED, SESSION_CONFLICT or NOT_ENOUGH_CREDITS',
  })
  acceptProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<SessionDto> {
    return this.sessions.acceptReschedule(user.id, sessionId);
  }

  @Patch(':sessionId/reschedule/decline')
  @ApiOperation({
    summary: "Decline the other participant's proposed time",
    description: 'The booking stays as it is.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'NOT_PROPOSAL_RECIPIENT',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'NO_RESCHEDULE_PROPOSAL',
  })
  declineProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<SessionDto> {
    return this.sessions.declineReschedule(user.id, sessionId);
  }

  @Patch(':sessionId/reschedule/withdraw')
  @ApiOperation({ summary: 'Withdraw your own proposed time' })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'NOT_PROPOSER' })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'NO_RESCHEDULE_PROPOSAL',
  })
  withdrawProposal(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<SessionDto> {
    return this.sessions.withdrawReschedule(user.id, sessionId);
  }

  @Patch(':sessionId/cancel')
  @ApiOperation({
    summary: 'Cancel a scheduled session',
    description:
      'Either participant, before the start; affects both. The learner gets all credits back, or half when cancelling in the last 24 hours (the teacher gets the other half).',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'SESSION_NOT_SCHEDULED or SESSION_ALREADY_STARTED',
  })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
    @Body() dto: CancelSessionDto,
  ): Promise<SessionDto> {
    return this.sessions.cancel(user.id, sessionId, dto);
  }

  @Patch(':sessionId/complete')
  @ApiOperation({
    summary: 'Confirm that a session took place',
    description:
      'Each participant, after the end time. When both confirmed, the session is completed and the teacher gets the credits.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'SESSION_NOT_ENDED, SESSION_NOT_SCHEDULED or SESSION_DISPUTED',
  })
  complete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<SessionDto> {
    return this.sessions.complete(user.id, sessionId);
  }

  @Patch(':sessionId/dispute')
  @ApiOperation({
    summary: 'Report a problem with a session',
    description:
      'Either participant, from the start until the session is completed. The credits stay held until an administrator decides.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: SessionDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'SESSION_NOT_STARTED, SESSION_NOT_SCHEDULED or SESSION_DISPUTED',
  })
  reportProblem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
    @Body() dto: ReportProblemDto,
  ): Promise<SessionDto> {
    return this.sessions.reportProblem(user.id, sessionId, dto);
  }
}
