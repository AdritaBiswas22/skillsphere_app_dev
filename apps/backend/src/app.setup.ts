import { fileURLToPath } from 'node:url';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import type { Env } from './config/env.validation.js';
import { CHAT_SWAGGER_DESCRIPTION } from './modules/chat/chat.docs.js';
import {
  AVATARS_PATH,
  avatarsDirectory,
} from './modules/profiles/avatar-storage.js';

/** Every route lives under this prefix, e.g. /api/v1/health. */
export const API_PREFIX = 'api/v1';
/** Interactive API documentation (Swagger UI). JSON spec at /api/docs-json. */
export const SWAGGER_PATH = 'api/docs';
/** Portraits of the fictional demo students: public files in apps/backend/demo/portraits. */
export const PORTRAITS_PATH = '/media/portraits/';
const PORTRAITS_DIR = fileURLToPath(
  new URL('../demo/portraits/', import.meta.url),
);

/**
 * Applies the HTTP configuration shared by the real server (main.ts) and the
 * end-to-end tests, so tests exercise exactly what runs in production.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // 0. The client's real address (`req.ip`, used by the rate limits) behind a
  //    hosting provider. Only the last TRUST_PROXY_HOPS proxies are believed, so
  //    addresses a client adds to X-Forwarded-For itself are ignored. Never
  //    `true`: that would believe the client. With 0 the header is not read.
  (app as NestExpressApplication).set(
    'trust proxy',
    config.get('TRUST_PROXY_HOPS', { infer: true }),
  );

  // 1. All routes under /api/v1
  app.setGlobalPrefix(API_PREFIX);

  // 2. Security headers (X-Content-Type-Options, X-Frame-Options, CSP, ...)
  app.use(helmet());

  (app as NestExpressApplication).useStaticAssets(PORTRAITS_DIR, {
    prefix: PORTRAITS_PATH,
    index: false,
  });
  (app as NestExpressApplication).useStaticAssets(
    avatarsDirectory(config.get('DATABASE_URL', { infer: true })),
    { prefix: AVATARS_PATH, index: false },
  );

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
