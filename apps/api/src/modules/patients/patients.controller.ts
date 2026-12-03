import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthUser } from '../../common/types/auth-user';
import { Role } from '../../generated/prisma/enums';
import { AuditRead } from '../audit/audit-read.decorator';
import { CreatePatientDto } from './dto/create-patient.dto';
import { ListPatientsQueryDto } from './dto/list-patients.query';
import { PatientsService } from './patients.service';

// Reads: any logged-in role (ADMIN, DOCTOR, COORDINATOR). Every read is audited.
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @AuditRead({ entity: 'Patient', from: 'response', view: 'patient-list' })
  list(@Query() query: ListPatientsQueryDto) {
    return this.patients.list(query);
  }

  @Get(':id')
  @AuditRead({ entity: 'Patient', from: 'param', param: 'id', view: 'patient-summary' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.patients.findOne(id);
  }

  @Get(':id/timeline')
  @AuditRead({ entity: 'Patient', from: 'param', param: 'id', view: 'patient-timeline' })
  timeline(@Param('id', ParseUUIDPipe) id: string) {
    return this.patients.timeline(id);
  }

  @Post()
  @Roles(Role.ADMIN, Role.COORDINATOR)
  create(@Body() dto: CreatePatientDto, @CurrentUser() user: AuthUser) {
    return this.patients.create(dto, user);
  }
}
