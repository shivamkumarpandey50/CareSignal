import { SetMetadata } from '@nestjs/common';
import type { AuditEntity } from './audit.service';

export const AUDIT_READ_KEY = 'auditRead';

export type AuditReadOptions =
  /** The id is in the URL, e.g. GET /patients/:id → from: 'param', param: 'id' */
  | { entity: AuditEntity; from: 'param'; param: string; view: string }
  /** A paginated list: log every id in response.data */
  | { entity: AuditEntity; from: 'response'; view: string };

/**
 * Marks a route as a read of sensitive data. AuditReadInterceptor writes the audit rows
 * after the handler succeeds. Declaring it on the route (not inside the service) keeps the
 * rule visible: you can see which endpoints are audited by reading the controller.
 */
export const AuditRead = (options: AuditReadOptions) => SetMetadata(AUDIT_READ_KEY, options);
