import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from '../types/auth-user';

/**
 * Gives every request an id and logs one line when the response is sent:
 *   GET /patients/3f2a… 200 12ms user=<id> req=<requestId>
 *
 * We log the path WITHOUT the query string on purpose: a search like ?search=Ramesh
 * would put a patient's name into the logs, and logs are not protected like the database.
 */
@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(request: AppRequest, response: Response, next: NextFunction): void {
    const started = performance.now();
    request.requestId = randomUUID();
    response.setHeader('X-Request-Id', request.requestId);

    // 'finish' fires after the guards have run, so request.user is known by then.
    response.on('finish', () => {
      const ms = Math.round(performance.now() - started);
      const path = request.originalUrl.split('?')[0];
      this.logger.log(
        `${request.method} ${path} ${response.statusCode} ${ms}ms user=${request.user?.id ?? '-'} req=${request.requestId}`,
      );
    });

    next();
  }
}
