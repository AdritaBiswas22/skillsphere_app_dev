import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { Env } from './config/env.validation.js';
import { CHAT_SWAGGER_DESCRIPTION } from './modules/chat/chat.docs.js';

/** Every route lives under this prefix, e.g. /api/v1/health. */
export const API_PREFIX = 'api/v1';
/** Interactive API documentation (Swagger UI). JSON spec at /api/docs-json. */
export const SWAGGER_PATH = 'api/docs';

/**
 * Applies the HTTP configuration shared by the real server (main.ts) and the
 * end-to-end tests, so tests exercise exactly what runs in production.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // 1. All routes under /api/v1
  app.setGlobalPrefix(API_PREFIX);

  // 2. Security headers (X-Content-Type-Options, X-Frame-Options, CSP, ...)
  app.use(helmet());

  // 3. CORS: which browser origins (e.g. the admin dashboard) may call the API.
  //    Mobile apps are not browsers, so CORS does not affect them.
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
  });

  // 4. Validate and sanitise every incoming request body/query/param.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties without validation decorators
      forbidNonWhitelisted: true, // ...and reject requests that send them
      transform: true, // turn plain JSON into DTO class instances
    }),
  );

  // 5. Swagger / OpenAPI docs
  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('SkillSphere API')
        .setDescription(
          'REST API for SkillSphere - student skill exchange and peer mentorship.',
        )
        .setVersion('1.0')
        .addBearerAuth() // JWT auth arrives in Phase 3
        // Swagger can't describe WebSockets: the Socket.IO chat protocol is documented in this tag.
        .addTag('Chat', CHAT_SWAGGER_DESCRIPTION)
        .build(),
    );
    SwaggerModule.setup(SWAGGER_PATH, app, document, {
      customSiteTitle: 'SkillSphere API Docs',
    });
  }
}
