import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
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
  CreateReviewDto,
  ReviewDto,
  ReviewListQueryDto,
  ReviewPageDto,
} from './dto/reviews.dto.js';
import { ReviewsService } from './reviews.service.js';

@ApiTags('Reviews')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@ApiBadRequestResponse({
  type: ErrorResponseDto,
  description: 'Invalid input or id',
})
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('sessions/:sessionId/review')
  @ApiOperation({
    summary: 'Review the other participant of a completed session',
    description:
      'Each participant can write one public review per session. It cannot be changed or deleted.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiCreatedResponse({ type: ReviewDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'SESSION_NOT_FOUND (also for sessions of other students)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'SESSION_NOT_COMPLETED or ALREADY_REVIEWED',
  })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
    @Body() dto: CreateReviewDto,
  ): Promise<ReviewDto> {
    return this.reviews.create(user.id, sessionId, dto);
  }

  @Get('profiles/:userId/reviews')
  @ApiOperation({
    summary: 'Reviews a student received, with the average rating',
    description: 'For every student whose profile you can see.',
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ type: ReviewPageDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'PROFILE_NOT_FOUND',
  })
  listReceived(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', UuidParamPipe) userId: string,
    @Query() query: ReviewListQueryDto,
  ): Promise<ReviewPageDto> {
    return this.reviews.listReceived(user.id, userId, query);
  }
}
