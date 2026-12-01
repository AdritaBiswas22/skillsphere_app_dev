import {
  Body,
  Controller,
  Delete,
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
  ApiNoContentResponse,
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
  CreateSkillListingDto,
  MySkillsDto,
  SkillCategoryDto,
  SkillListingDto,
  SkillPageDto,
  SkillSearchQueryDto,
  UpdateSkillListingDto,
} from './dto/skills.dto.js';
import { SkillsService } from './skills.service.js';

@ApiTags('Skills')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('skills')
export class SkillsController {
  constructor(private readonly skills: SkillsService) {}

  @Get('categories')
  @ApiOperation({
    summary: 'List skill categories',
    description:
      'Active categories in display order, with their number of active skills.',
  })
  @ApiOkResponse({ type: [SkillCategoryDto] })
  categories(): Promise<SkillCategoryDto[]> {
    return this.skills.listCategories();
  }

  @Get()
  @ApiOperation({
    summary: 'Search the skill catalogue',
    description:
      'Active skills only, sorted by name. Filter by name (case-insensitive) and/or category; paginated.',
  })
  @ApiOkResponse({ type: SkillPageDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid query parameters',
  })
  search(@Query() query: SkillSearchQueryDto): Promise<SkillPageDto> {
    return this.skills.searchSkills(query);
  }

  @Get('me')
  @ApiOperation({
    summary: 'My skill listings',
    description: 'Skills you teach and skills you want to learn.',
  })
  @ApiOkResponse({ type: MySkillsDto })
  mine(@CurrentUser() user: AuthenticatedUser): Promise<MySkillsDto> {
    return this.skills.getMySkills(user.id);
  }

  @Post('me')
  @ApiOperation({
    summary: 'Add a skill listing',
    description: 'List a skill you can teach (TEACH) or want to learn (LEARN).',
  })
  @ApiCreatedResponse({ type: SkillListingDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid input',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Code SKILL_NOT_FOUND (missing or inactive skill)',
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'Code SKILL_ALREADY_LISTED or LISTING_LIMIT_REACHED',
  })
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSkillListingDto,
  ): Promise<SkillListingDto> {
    return this.skills.addMySkill(user.id, dto);
  }

  @Patch('me/:listingId')
  @ApiOperation({
    summary: 'Update one of my listings',
    description:
      'Only the level and description can change. To change the skill or type, remove the listing and add a new one.',
  })
  @ApiParam({ name: 'listingId', format: 'uuid' })
  @ApiOkResponse({ type: SkillListingDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid input or id (code INVALID_ID)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Code LISTING_NOT_FOUND (missing or not yours)',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('listingId', UuidParamPipe) listingId: string,
    @Body() dto: UpdateSkillListingDto,
  ): Promise<SkillListingDto> {
    return this.skills.updateMySkill(user.id, listingId, dto);
  }

  @Delete('me/:listingId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove one of my listings',
    description: 'Deletes only your listing; the skill stays in the catalogue.',
  })
  @ApiParam({ name: 'listingId', format: 'uuid' })
  @ApiNoContentResponse({ description: 'Listing removed' })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid id (code INVALID_ID)',
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: 'Code LISTING_NOT_FOUND (missing or not yours)',
  })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('listingId', UuidParamPipe) listingId: string,
  ): Promise<void> {
    return this.skills.removeMySkill(user.id, listingId);
  }
}
