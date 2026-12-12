import { ApiProperty } from '@nestjs/swagger';
import { AuthUserDto } from '../dto/auth-responses.dto.js';

/**
 * What the admin dashboard receives from web refresh. Never the refresh
 * token: that travels only in the HttpOnly cookie.
 */
export class WebSessionDto {
  @ApiProperty({ example: 'Bearer', enum: ['Bearer'] })
  tokenType!: 'Bearer';

  @ApiProperty({
    description:
      'Short-lived JWT, kept in memory only. Send as "Authorization: Bearer <token>".',
  })
  accessToken!: string;

  @ApiProperty({
    example: 600,
    description: 'Seconds until the access token expires (at most 10 minutes).',
  })
  accessTokenExpiresIn!: number;

  @ApiProperty({
    format: 'date-time',
    description:
      'When this sign-in ends for good (8 hours after it started); then sign in again.',
  })
  sessionExpiresAt!: Date;
}

/** What the admin dashboard receives from web login. */
export class WebLoginResponseDto extends WebSessionDto {
  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;
}
