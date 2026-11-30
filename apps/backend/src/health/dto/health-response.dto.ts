import { ApiProperty } from '@nestjs/swagger';

export class DatabaseHealthDto {
  @ApiProperty({ enum: ['up', 'down'], example: 'up' })
  status!: 'up' | 'down';

  @ApiProperty({
    description:
      'Round-trip time of `SELECT 1` in milliseconds (null when down)',
    example: 4,
    nullable: true,
    type: Number,
  })
  latencyMs!: number | null;
}

/** Shape of GET /api/v1/health. Used for the response and for Swagger docs. */
export class HealthResponseDto {
  @ApiProperty({
    enum: ['ok', 'error'],
    example: 'ok',
    description: '"ok" when every dependency is up',
  })
  status!: 'ok' | 'error';

  @ApiProperty({ example: '2026-12-01T08:30:00.000Z', format: 'date-time' })
  timestamp!: string;

  @ApiProperty({
    description: 'Seconds since the server process started',
    example: 42,
  })
  uptimeSeconds!: number;

  @ApiProperty({ example: 'development' })
  environment!: string;

  @ApiProperty({ type: DatabaseHealthDto })
  database!: DatabaseHealthDto;
}
