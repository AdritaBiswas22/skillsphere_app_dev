import { ApiProperty } from '@nestjs/swagger';

export class MessageResponseDto {
  @ApiProperty({
    example: 'Registration received. Please check your university email.',
  })
  message!: string;
}

export class TokenPairDto {
  @ApiProperty({ example: 'Bearer', enum: ['Bearer'] })
  tokenType!: 'Bearer';

  @ApiProperty({
    description: 'Short-lived JWT. Send as "Authorization: Bearer <token>".',
  })
  accessToken!: string;

  @ApiProperty({
    example: 900,
    description: 'Seconds until the access token expires.',
  })
  accessTokenExpiresIn!: number;

  @ApiProperty({
    description:
      'Opaque, single-use token for POST /auth/refresh. Store it securely.',
  })
  refreshToken!: string;

  @ApiProperty({ format: 'date-time' })
  refreshTokenExpiresAt!: Date;
}

class UniversitySummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'Northbridge University' }) name!: string;
  @ApiProperty({ example: 'NBU', nullable: true, type: String }) shortName!:
    string | null;
}

class ProfileSummaryDto {
  @ApiProperty({ example: 'Maya Fernandes' }) fullName!: string;
  @ApiProperty({ example: 'Maya F.' }) displayName!: string;
  @ApiProperty({ nullable: true, type: String }) avatarUrl!: string | null;
}

export class AuthUserDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'maya.fernandes@student.northbridge.example' })
  email!: string;
  @ApiProperty({ enum: ['STUDENT', 'ADMIN'] }) role!: string;
  @ApiProperty({
    enum: ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'],
  })
  status!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: Date })
  emailVerifiedAt!: Date | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: Date;
  @ApiProperty({ type: UniversitySummaryDto, nullable: true })
  university!: UniversitySummaryDto | null;
  @ApiProperty({ type: ProfileSummaryDto, nullable: true })
  profile!: ProfileSummaryDto | null;
}

export class LoginResponseDto extends TokenPairDto {
  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;
}
