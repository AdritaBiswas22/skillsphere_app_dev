import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { AVATAR_TYPES } from './avatar-image.js';
import { AvatarsService } from './avatars.service.js';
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
  constructor(
    private readonly profiles: ProfilesService,
    private readonly avatars: AvatarsService,
  ) {}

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
      'Send only the fields that change. Email, picture, university and account settings cannot be changed here (unknown fields are rejected).',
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

  @Put('me/avatar')
  @Throttle({ default: { limit: 20, ttl: 60_000 } }) // Each picture takes real work.
  @ApiOperation({
    summary: 'Upload or replace my profile picture',
    description:
      'The request body is the picture itself (JPEG, PNG or WebP, at most 5 MB). It is saved as a new square JPEG without hidden photo data. If anything fails, the previous picture stays.',
  })
  @ApiConsumes(...AVATAR_TYPES)
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  @ApiOkResponse({ type: MyProfileDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Not a readable JPEG, PNG or WebP (code INVALID_IMAGE)',
  })
  @ApiPayloadTooLargeResponse({
    type: ErrorResponseDto,
    description: 'Code IMAGE_TOO_LARGE',
  })
  uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<MyProfileDto> {
    return this.avatars.upload(user.id, request);
  }

  @Delete('me/avatar')
  @ApiOperation({ summary: 'Remove my profile picture' })
  @ApiOkResponse({ type: MyProfileDto })
  removeAvatar(@CurrentUser() user: AuthenticatedUser): Promise<MyProfileDto> {
    return this.avatars.remove(user.id);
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
