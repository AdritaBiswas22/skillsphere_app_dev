import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../config/env.validation.js';
import { MailModule } from '../mail/mail.module.js';
import { UniversitiesModule } from '../universities/universities.module.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { OneTimeTokenService } from './one-time-token.service.js';
import { SessionService } from './session.service.js';

@Module({
  imports: [
    MailModule,
    UniversitiesModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const issuer = config.get('JWT_ISSUER', { infer: true });
        const audience = config.get('JWT_AUDIENCE', { infer: true });
        return {
          secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
          signOptions: {
            algorithm: 'HS256',
            expiresIn: config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
            issuer,
            audience,
          },
          // Pinning the algorithm blocks "alg: none" and algorithm-confusion attacks.
          verifyOptions: { algorithms: ['HS256'], issuer, audience },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AccessTokenService,
    SessionService,
    OneTimeTokenService,
    JwtAuthGuard,
  ],
  // AccessTokenService + SessionService: the chat gateway authenticates socket
  // handshakes with exactly the same checks as JwtAuthGuard.
  exports: [JwtAuthGuard, AccessTokenService, SessionService],
})
export class AuthModule {}
