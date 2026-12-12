import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { API_PREFIX, configureApp, SWAGGER_PATH } from './app.setup.js';
import type { Env } from './config/env.validation.js';

async function bootstrap(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';

  const app = await NestFactory.create(AppModule, {
    // Readable coloured logs in development, structured JSON logs in production.
    logger: new ConsoleLogger({
      prefix: 'SkillSphere',
      json: isProduction,
      colors: !isProduction,
    }),
  });

  configureApp(app);

  // Close the database pool cleanly on Ctrl+C / process stop.
  app.enableShutdownHooks();

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  const host = config.get('LISTEN_HOST', { infer: true });
  await (host ? app.listen(port, host) : app.listen(port));

  const logger = new Logger('Bootstrap');
  if (isProduction && config.get('TRUST_PROXY_HOPS', { infer: true }) === 0) {
    logger.warn(
      'TRUST_PROXY_HOPS is 0. Behind a hosting provider all clients then share one rate limit.',
    );
  }
  if (isProduction && !config.get('CLOUDINARY_CLOUD_NAME', { infer: true })) {
    logger.warn(
      'Profile pictures are files on this server. They are lost if its disk is not kept.',
    );
  }
  logger.log(`API ready at http://localhost:${port}/${API_PREFIX}`);
  if (config.get('SWAGGER_ENABLED', { infer: true })) {
    logger.log(`Swagger docs at http://localhost:${port}/${SWAGGER_PATH}`);
  }
}

await bootstrap();
