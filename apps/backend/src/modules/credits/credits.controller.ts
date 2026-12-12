import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CreditsService } from './credits.service.js';
import {
  CreditSummaryDto,
  CreditTransactionPageDto,
  CreditTransactionQueryDto,
} from './dto/credits.dto.js';
import { CREDITS_PER_HOUR } from './price.js';

/** Read-only: credits only change together with a booking. */
@ApiTags('Credits')
@ApiBearerAuth()
@ApiUnauthorizedResponse({
  type: ErrorResponseDto,
  description: 'Missing, invalid or expired access token',
})
@Controller('credits')
export class CreditsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credits: CreditsService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My learning credits',
    description:
      'The endpoint exists only after the launch of credits, so a 404 means that sessions are free.',
  })
  @ApiOkResponse({ type: CreditSummaryDto })
  async summary(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CreditSummaryDto> {
    const balance = await this.credits.balance(this.prisma, user.id);
    return { ...balance, pricePerHour: CREDITS_PER_HOUR };
  }

  @Get('transactions')
  @ApiOperation({ summary: 'My credit history, newest first' })
  @ApiOkResponse({ type: CreditTransactionPageDto })
  transactions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CreditTransactionQueryDto,
  ): Promise<CreditTransactionPageDto> {
    return this.credits.history(this.prisma, user.id, query);
  }
}
