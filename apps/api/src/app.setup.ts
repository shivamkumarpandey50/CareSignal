import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, Response } from 'express';
import { json } from 'express';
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

  // FHIR bundles are much bigger than any other request, so only the import route gets a 5 MB limit
  // (and FHIR's own media type). Every other route keeps the 100 KB default.
  // Registered before Nest's default parser, which then sees the body is already read and skips it.
  app.use('/fhir/import', jsonWithJsonErrors({ limit: '5mb', type: ['application/json', 'application/fhir+json'] }));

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

/**
 * express.json(), but a body that is too big (413) or not valid JSON (400) gets the same JSON error
 * shape as every other API error, instead of Express's HTML error page.
 */
function jsonWithJsonErrors(options: Parameters<typeof json>[0]) {
  const parse = json(options);
  return (req: Request, res: Response, next: NextFunction) => {
    parse(req, res, (error?: unknown) => {
      if (!error) return next();
      const statusCode = (error as { status?: number }).status ?? 400;
      res.status(statusCode).json({
        statusCode,
        error: statusCode === 413 ? 'Payload Too Large' : 'Bad Request',
        message: statusCode === 413 ? 'The bundle is larger than 5 MB; split it into smaller bundles' : 'The body is not valid JSON',
        path: req.originalUrl.split('?')[0],
        timestamp: new Date().toISOString(),
      });
    });
  };
}
