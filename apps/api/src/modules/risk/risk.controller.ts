import { Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { AuditAction, Role } from '../../generated/prisma/enums';
import { AuditService } from '../audit/audit.service';
import { PatientsService } from '../patients/patients.service';
import { RiskService } from './risk.service';

// Scores are normally calculated automatically after a note is processed.
// These routes are for "score again now" and for re-scoring everyone after the rules change.
@Controller()
export class RiskController {
  constructor(
    private readonly risk: RiskService,
    private readonly patients: PatientsService,
    private readonly audit: AuditService,
  ) {}

  @Post('patients/:id/risk/recalculate')
  @Roles(Role.ADMIN, Role.DOCTOR)
  @HttpCode(HttpStatus.ACCEPTED)
  async recalculate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    await this.patients.ensureExists(id);
    await this.audit.log({
      userId: user.id,
      action: AuditAction.UPDATE,
      entity: 'Patient',
      entityId: id,
      metadata: { action: 'risk-recalculate' },
    });
    await this.risk.enqueue({ patientId: id, requestedById: user.id });
    return { patientId: id, status: 'QUEUED' };
  }

  @Post('risk/recalculate-all')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.ACCEPTED)
  async recalculateAll(@CurrentUser() user: AuthUser) {
    await this.audit.log({
      userId: user.id,
      action: AuditAction.UPDATE,
      entity: 'Patient',
      metadata: { action: 'risk-recalculate-all' },
    });
    return { queued: await this.risk.enqueueAll(user.id) };
  }
}
