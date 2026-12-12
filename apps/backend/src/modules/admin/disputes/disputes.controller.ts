import { Body, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../../auth/auth.types.js';
import { AdminController } from '../admin-controller.decorator.js';
import { DisputesService } from './disputes.service.js';
import {
  DisputeDetailDto,
  DisputeListQueryDto,
  DisputePageDto,
  ResolveDisputeDto,
} from './dto/disputes.dto.js';

/**
 * Disputed sessions, for administrators only (role read from the database on
 * every request). The list and detail only read (12.4B); resolving decides a
 * dispute once, with its payout and audit entry (12.4C).
 */
@AdminController('disputes')
export class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Get()
  @ApiOperation({
    summary: 'Disputed sessions (admin)',
    description:
      'Open disputes oldest first, or resolved ones newest first. The list never contains the reason or email addresses.',
  })
  @ApiOkResponse({ type: DisputePageDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  list(@Query() query: DisputeListQueryDto): Promise<DisputePageDto> {
    return this.disputes.list(query);
  }

  @Get(':sessionId')
  @ApiOperation({
    summary: 'One disputed session (admin)',
    description:
      'With the reason, both participants (with email addresses), the credits held, the session credit history and the decision.',
  })
  @ApiOkResponse({ type: DisputeDetailDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'INVALID_ID' })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'DISPUTE_NOT_FOUND: unknown session, or no dispute',
  })
  detail(
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<DisputeDetailDto> {
    return this.disputes.detail(sessionId);
  }

  @Post(':sessionId/resolve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Decide a dispute (admin)',
    description:
      'Final (decision F): the decision, the final status, the payout of the held credits and the audit entry are saved together. Students see "SkillSphere team", never the administrator.',
  })
  @ApiOkResponse({ type: DisputeDetailDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description:
      'Invalid body (the message lists the fields), INVALID_ID, OUTCOME_NOT_ALLOWED',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: 'ROLE_NOT_ALLOWED, OWN_SESSION',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'DISPUTE_NOT_FOUND: unknown session, or no dispute',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'DISPUTE_ALREADY_RESOLVED (also for a repeated or simultaneous request), RESOLUTION_REFUSED',
  })
  resolve(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
    @Body() body: ResolveDisputeDto,
  ): Promise<DisputeDetailDto> {
    return this.disputes.resolve(admin.id, sessionId, body);
  }
}
