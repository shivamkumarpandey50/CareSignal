import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';

export type AuditEntity = 'Patient' | 'User' | 'Encounter' | 'ClinicalNote' | 'Alert';

export interface AuditEntry {
  userId: string;
  action: AuditAction;
  entity: AuditEntity;
  entityId?: string;
  /** Context only (view name, IP). Never put patient data in here. */
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Pass `db` (a transaction client) to write the audit row in the same transaction as the
   * change it describes: either both are saved or neither is.
   */
  async log(entry: AuditEntry, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.auditLog.create({ data: entry });
  }

  /**
   * One row per patient viewed, even for a list page of 20 patients.
   * That costs more rows, but "who has seen patient X?" stays a simple, indexed query
   * on (entity, entity_id) instead of searching inside JSON.
   */
  async logReads(userId: string, entity: AuditEntity, entityIds: string[], metadata?: Prisma.InputJsonValue) {
    if (entityIds.length === 0) return;
    await this.prisma.auditLog.createMany({
      data: entityIds.map((entityId) => ({ userId, action: AuditAction.READ, entity, entityId, metadata })),
    });
  }
}
