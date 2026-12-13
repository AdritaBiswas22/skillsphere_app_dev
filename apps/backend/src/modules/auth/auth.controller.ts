import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { AuthService } from './auth.service.js';
import type { AuthenticatedUser, ClientInfo } from './auth.types.js';
import {
  EmailRequestDto,
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth-requests.dto.js';
import {
  AuthUserDto,
  LoginResponseDto,
  MessageResponseDto,
  TokenPairDto,
} from './dto/auth-responses.dto.js';
import { ACCOUNT_THROTTLER, AUTH_THROTTLER, RateLimit } from './rate-limit.js';

export function clientInfo(req: Request): ClientInfo {
  return {
    userAgent: req.get('user-agent') ?? undefined,
    ipAddress: req.ip ?? undefined,
  };
}

@ApiTags('Auth')
@ApiTooManyRequestsResponse({
  type: ErrorResponseDto,
  description: 'Rate limit reached (code RATE_LIMITED)',
})
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(AUTH_THROTTLER, ACCOUNT_THROTTLER)
  @ApiOperation({
    summary: 'Register a student account',
    description:
      'The email domain must belong to a participating university. Always answers with the same message (even if the email is already registered) and emails a verification link. The account cannot log in until the email is verified.',
  })
  @ApiAcceptedResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Invalid input, or code UNIVERSITY_DOMAIN_NOT_ALLOWED',
  })
  register(@Body() dto: RegisterDto): Promise<MessageResponseDto> {
    return this.auth.register(dto);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @RateLimit(AUTH_THROTTLER)
  @ApiOperation({
    summary: 'Verify the university email with the emailed token',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'code INVALID_OR_EXPIRED_TOKEN',
  })
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<MessageResponseDto> {
    return this.auth.verifyEmail(dto.token);
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(AUTH_THROTTLER, ACCOUNT_THROTTLER)
  @ApiOperation({
    summary: 'Send a new verification email',
    description:
      'Same answer whether or not the account exists. At most one email per cooldown period.',
  })
  @ApiAcceptedResponse({ type: MessageResponseDto })
  resendVerification(
    @Body() dto: EmailRequestDto,
  ): Promise<MessageResponseDto> {
    return this.auth.resendVerification(dto.email);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @RateLimit(AUTH_THROTTLER, ACCOUNT_THROTTLER)
  @ApiOperation({ summary: 'Log in with university email and password' })
  @ApiOkResponse({ type: LoginResponseDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description:
      'code INVALID_CREDENTIALS (same for unknown email and wrong password)',
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description:
      'code EMAIL_NOT_VERIFIED, ACCOUNT_SUSPENDED or ACCOUNT_DEACTIVATED',
  })
  login(@Body() dto: LoginDto, @Req() req: Request): Promise<LoginResponseDto> {
    return this.auth.login(dto, clientInfo(req));
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a refresh token for new tokens (rotation)',
    description:
      'Each refresh token works once. Re-using an old one ends the whole session (code REFRESH_TOKEN_REUSED). Clients must not refresh in parallel.',
  })
  @ApiOkResponse({ type: TokenPairDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: 'code INVALID_REFRESH_TOKEN or REFRESH_TOKEN_REUSED',
  })
  refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
  ): Promise<TokenPairDto> {
    return this.auth.refresh(dto.refreshToken, clientInfo(req));
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Log out on this device (ends the session of this refresh token)',
  })
  @ApiNoContentResponse({
    description: 'Logged out (also returned for unknown tokens)',
  })
  async logout(@Body() dto: RefreshTokenDto): Promise<void> {
    await this.auth.logout(dto.refreshToken);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Log out on all devices' })
  @ApiNoContentResponse({
    description: 'Every session of the current user was ended',
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  async logoutAll(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    await this.auth.logoutAll(user.id);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(AUTH_THROTTLER, ACCOUNT_THROTTLER)
  @ApiOperation({
    summary: 'Request a password-reset email',
    description: 'Same answer whether or not the account exists.',
  })
  @ApiAcceptedResponse({ type: MessageResponseDto })
  forgotPassword(@Body() dto: EmailRequestDto): Promise<MessageResponseDto> {
    return this.auth.forgotPassword(dto.email);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @RateLimit(AUTH_THROTTLER)
  @ApiOperation({
    summary: 'Set a new password with the emailed token (logs out all devices)',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Weak password, mismatch, or code INVALID_OR_EXPIRED_TOKEN',
  })
  resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponseDto> {
    return this.auth.resetPassword(dto);
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The logged-in user' })
  @ApiOkResponse({ type: AuthUserDto })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description:
      'code AUTH_REQUIRED, ACCESS_TOKEN_EXPIRED, INVALID_ACCESS_TOKEN or SESSION_REVOKED',
  })
  me(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserDto> {
    return this.auth.getCurrentUser(user.id);
  }
}
