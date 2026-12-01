import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The shape of every error response (produced by AllExceptionsFilter). Used in Swagger docs. */
export class ErrorResponseDto {
  @ApiProperty({ example: 401 }) statusCode!: number;
  @ApiProperty({ example: 'Unauthorized' }) error!: string;
  @ApiPropertyOptional({
    example: 'INVALID_CREDENTIALS',
    description:
      'Machine-readable reason the app can react to (e.g. EMAIL_NOT_VERIFIED).',
  })
  code?: string;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    example: 'Invalid email or password.',
  })
  message!: string | string[];
  @ApiProperty({ example: '/api/v1/auth/login' }) path!: string;
  @ApiProperty({ format: 'date-time' }) timestamp!: string;
}
