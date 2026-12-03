import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { AuditRead } from '../audit/audit-read.decorator';
import { CreateEncounterDto } from './dto/create-encounter.dto';
import { EncountersService } from './encounters.service';

// Nested under the patient: an encounter always belongs to exactly one patient.
@Controller('patients/:patientId/encounters')
export class EncountersController {
  constructor(private readonly encounters: EncountersService) {}

  @Get()
  // Logged against the Patient, so "who saw patient X" also covers their encounters.
  @AuditRead({ entity: 'Patient', from: 'param', param: 'patientId', view: 'encounter-list' })
  list(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.encounters.listForPatient(patientId);
  }

  @Post()
  @Roles(Role.ADMIN, Role.COORDINATOR)
  create(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateEncounterDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.encounters.create(patientId, dto, user);
  }
}
