import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware.js';
import { type Env, validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { buildThrottlers } from './modules/auth/rate-limit.js';
import { CreditsModule } from './modules/credits/credits.module.js';
import { LAUNCHED } from './modules/credits/launch.js';
import { DiscoveryModule } from './modules/discovery/discovery.module.js';
import { LearningRequestsModule } from './modules/learning-requests/learning-requests.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { ProfilesModule } from './modules/profiles/profiles.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { SessionsModule } from './modules/sessions/sessions.module.js';
import { SkillsModule } from './modules/skills/skills.module.js';
import { UniversitiesModule } from './modules/universities/universities.module.js';
import { VideoModule } from './modules/video/video.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

/**
 * The root module: infrastructure plus the feature modules (auth, profiles,
 * skills, universities, discovery, learning requests, sessions, video, chat,
 * notifications, reviews).
 */
@Module({
  imports: [
    // Loads apps/backend/.env and validates it once at startup.
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),

    // Rate limiting: a general limit on every route, plus strict per-IP and
    // per-email limits on endpoints marked with @RateLimit (login, register ...).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: buildThrottlers((key) => config.get(key, { infer: true })),
        errorMessage: 'Too many requests. Please wait a moment and try again.',
      }),
    }),

    PrismaModule,
    HealthModule,
    AuthModule,
    ProfilesModule,
    SkillsModule,
    UniversitiesModule,
    DiscoveryModule,
    LearningRequestsModule,
    SessionsModule,
    VideoModule,
    ChatModule,
    NotificationsModule,
    AdminModule,
    ...(LAUNCHED ? [CreditsModule, ReviewsModule] : []),
  ],
  providers: [
    // Global guards run in this order: rate limiting first (cheap), then
    // authentication, then roles (@Roles() and everything under /admin).
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // '{*splat}' = every path, including '/' (Express 5 route syntax).
    consumer.apply(RequestLoggerMiddleware).forRoutes('{*splat}');
  }
}
