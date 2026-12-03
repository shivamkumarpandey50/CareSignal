import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { concatMap, Observable } from 'rxjs';
import type { AppRequest } from '../../common/types/auth-user';
import { AUDIT_READ_KEY, type AuditReadOptions } from './audit-read.decorator';
import { AuditService } from './audit.service';

/**
 * Writes READ audit rows for routes marked with @AuditRead().
 *
 * "Fail closed": the audit row is written BEFORE the response is sent. If the audit
 * write fails, the request fails too. Showing patient data without a record of who saw it
 * is worse than showing an error.
 */
@Injectable()
export class AuditReadInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<AuditReadOptions | undefined>(AUDIT_READ_KEY, context.getHandler());
    if (!options) return next.handle();

    const request = context.switchToHttp().getRequest<AppRequest>();

    // concatMap waits for the async audit write, then passes the original body through unchanged.
    return next.handle().pipe(
      concatMap(async (body: unknown) => {
        if (request.user) {
          const ids = collectIds(options, request, body);
          await this.audit.logReads(request.user.id, options.entity, ids, { view: options.view });
        }
        return body;
      }),
    );
  }
}

function collectIds(options: AuditReadOptions, request: AppRequest, body: unknown): string[] {
  if (options.from === 'param') {
    const id = request.params[options.param];
    return typeof id === 'string' ? [id] : [];
  }
  const data = (body as { data?: Array<{ id?: unknown }> } | undefined)?.data ?? [];
  return data.map((row) => row.id).filter((id): id is string => typeof id === 'string');
}
