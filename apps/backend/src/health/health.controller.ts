import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator.js';
import { HealthResponseDto } from './dto/health-response.dto.js';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@Public() // monitoring tools have no login
@SkipThrottle() // monitoring tools poll this often; never rate-limit it
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * GET /api/v1/health
   * 200 when the API and database are healthy, 503 when the database is down.
   * `passthrough: true` lets us set the status code while Nest still
   * serialises the returned object as JSON.
   */
  @Get()
  @ApiOperation({ summary: 'Service health (API + database)' })
  @ApiOkResponse({
    type: HealthResponseDto,
    description: 'All dependencies are up',
  })
  @ApiServiceUnavailableResponse({
    type: HealthResponseDto,
    description: 'The database is unreachable',
  })
  async getHealth(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponseDto> {
    const result = await this.health.check();
    res.status(
      result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );
    return result;
  }
}
