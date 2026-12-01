import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DiscoveryService } from './discovery.service.js';
import {
  MatchPageDto,
  MatchQueryDto,
  StudentPageDto,
  StudentSearchQueryDto,
} from './dto/discovery.dto.js';

@ApiTags('Discovery')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@ApiBadRequestResponse({
  type: ErrorResponseDto,
  description: 'Invalid query parameters',
})
@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get('students')
  @ApiOperation({
    summary: 'Browse and search students',
    description:
      'Other students who are active, verified and visible - never you. Public card fields only. Filters combine with AND; skill/category/type/minLevel describe the same listing. Open a full profile with GET /profiles/:userId.',
  })
  @ApiOkResponse({ type: StudentPageDto })
  students(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: StudentSearchQueryDto,
  ): Promise<StudentPageDto> {
    return this.discovery.searchStudents(user.id, query);
  }

  @Get('matches')
  @ApiOperation({
    summary: 'Suggested students for you',
    description:
      'Ranked by transparent relevance points from your skill listings (see docs/ARCHITECTURE.md): skills they teach that you want to learn, skills they want to learn that you teach, level fit, related categories, same university. Each match lists its reasons. The score orders results; it is not a probability or a guarantee.',
  })
  @ApiOkResponse({ type: MatchPageDto })
  matches(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MatchQueryDto,
  ): Promise<MatchPageDto> {
    return this.discovery.findMatches(user.id, query);
  }
}
