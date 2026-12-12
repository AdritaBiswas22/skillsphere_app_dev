import { Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { VideoJoinDto } from './dto/video.dto.js';
import { VideoService } from './video.service.js';

@ApiTags('Sessions')
@ApiBearerAuth()
@Controller('sessions')
export class VideoController {
  constructor(private readonly video: VideoService) {}

  @Post(':sessionId/video/join')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Join the video class of a session',
    description:
      'Only the teacher and the learner, from 15 minutes before the agreed start until 15 minutes after the agreed end. After a reported problem, only students who were in the room at that moment can return.',
  })
  @ApiParam({ name: 'sessionId', format: 'uuid' })
  @ApiOkResponse({ type: VideoJoinDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'Missing, invalid or expired access token',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'SESSION_NOT_FOUND (also for sessions of other students)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      'SESSION_NOT_SCHEDULED, SESSION_DISPUTED, VIDEO_NOT_OPEN or VIDEO_CLOSED',
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: 'VIDEO_UNAVAILABLE',
  })
  join(
    @CurrentUser() user: AuthenticatedUser,
    @Param('sessionId', UuidParamPipe) sessionId: string,
  ): Promise<VideoJoinDto> {
    return this.video.join(user.id, sessionId);
  }
}
