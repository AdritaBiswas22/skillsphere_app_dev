import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
  MyProfileDto,
  PublicProfileDto,
  UpdateProfileDto,
} from './dto/profiles.dto.js';
import { ProfilesService } from './profiles.service.js';

@ApiTags('Profiles')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('profiles')
export class ProfilesController {
  constructor(private readonly profiles: ProfilesService) {}

  @Get('me')
  @ApiOperation({
    summary: 'My profile',
    description:
      'Your full profile, including private fields, plus your skill listings.',
  })
  @ApiOkResponse({ type: MyProfileDto })
  me(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileDto> {
    return this.profiles.getMyProfile(user.id);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update my profile',
    description:
      'Send only the fields that change. Email, avatar, university and account settings cannot be changed here (unknown fields are rejected).',
  })
  @ApiOkResponse({ type: MyProfileDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid input or unknown field',
  })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ): Promise<MyProfileDto> {
    return this.profiles.updateMyProfile(user.id, dto);
  }

  @Get(':userId')
  @ApiOperation({
    summary: "A student's public profile",
    description:
      'Public fields and skill listings only - never email, legal names or account details. Hidden, unverified, suspended and unknown accounts all return 404 PROFILE_NOT_FOUND.',
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResponse({ type: PublicProfileDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid id (code INVALID_ID)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Code PROFILE_NOT_FOUND',
  })
  byId(
    @CurrentUser() user: AuthenticatedUser,
    @Param('userId', UuidParamPipe) userId: string,
  ): Promise<PublicProfileDto> {
    return this.profiles.getPublicProfile(user.id, userId);
  }
}
