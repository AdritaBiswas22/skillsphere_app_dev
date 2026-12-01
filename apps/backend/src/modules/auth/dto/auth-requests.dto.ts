import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../password-policy.js';
import {
  IsValidPassword,
  Match,
  NormalizeEmail,
  NormalizeSpaces,
} from './validation.js';

const EMAIL_EXAMPLE = 'maya.fernandes@student.northbridge.example';
/** Letters (any language), accents, spaces, apostrophes, hyphens and dots; must start with a letter. */
export const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
/** Our tokens are 43-character base64url strings; allow some slack, reject anything else early. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,200}$/;

class EmailField {
  @ApiProperty({
    example: EMAIL_EXAMPLE,
    description: 'University email address (case-insensitive).',
  })
  @NormalizeEmail()
  @IsEmail(
    { require_tld: true, allow_ip_domain: false },
    { message: 'email must be a valid email address' },
  )
  @MaxLength(254)
  email!: string;
}

export class RegisterDto extends EmailField {
  @ApiProperty({ example: 'Maya Fernandes', minLength: 2, maxLength: 100 })
  @NormalizeSpaces()
  @IsString()
  @Length(2, 100)
  @Matches(NAME_PATTERN, {
    message:
      'fullName may only contain letters, spaces, apostrophes, hyphens and dots',
  })
  fullName!: string;

  @ApiProperty({
    example: 'blue-river-lantern-42',
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
    description:
      '12-128 characters with at least one letter and one number or symbol; not a common password; must not contain your email name.',
  })
  @IsString()
  @IsValidPassword({ emailField: 'email' })
  password!: string;

  @ApiProperty({ example: 'blue-river-lantern-42' })
  @IsString()
  @Match('password')
  confirmPassword!: string;
}

export class LoginDto extends EmailField {
  @ApiProperty({ example: 'blue-river-lantern-42' })
  @IsString()
  @Length(1, PASSWORD_MAX_LENGTH)
  password!: string;
}

/** For resend-verification and forgot-password. */
export class EmailRequestDto extends EmailField {}

export class VerifyEmailDto {
  @ApiProperty({
    description: 'The token from the verification email.',
    example: 'q9Vd0f2...',
  })
  @IsString()
  @Matches(TOKEN_PATTERN, { message: 'token is malformed' })
  token!: string;
}

export class RefreshTokenDto {
  @ApiProperty({
    description: 'The refresh token received at login or at the last refresh.',
  })
  @IsString()
  @Matches(TOKEN_PATTERN, { message: 'refreshToken is malformed' })
  refreshToken!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: 'The token from the password-reset email.' })
  @IsString()
  @Matches(TOKEN_PATTERN, { message: 'token is malformed' })
  token!: string;

  @ApiProperty({
    example: 'new-green-harbour-77',
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString()
  @IsValidPassword()
  newPassword!: string;

  @ApiProperty({ example: 'new-green-harbour-77' })
  @IsString()
  @Match('newPassword')
  confirmPassword!: string;
}
