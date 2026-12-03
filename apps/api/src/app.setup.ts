import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import type { Env } from './config/env.schema';

/**
 * App-level setup shared by main.ts and the e2e tests,
 * so tests run against exactly the same configuration as production.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // Secure HTTP headers (no MIME sniffing, no framing, HSTS, ...).
  app.use(helmet());

  // The web app calls the API from its own server, so every request comes from the web server's IP.
  // Trust X-Forwarded-For only from local/private addresses (this machine, the Docker network),
  // so the login rate limit and the audit log see the real user's IP and nobody outside can fake it.
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback, uniquelocal');

  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }).split(',').map((origin) => origin.trim()),
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip properties that have no decorator in the DTO
      forbidNonWhitelisted: true, // ...and reject the request if any were sent
      transform: true, // turn the plain JSON body into a DTO class instance (and "1" into 1 via @Type)
    }),
  );

  // Lets onModuleDestroy run on SIGTERM (docker stop), so DB connections close cleanly.
  app.enableShutdownHooks();
}
