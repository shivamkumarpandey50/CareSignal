import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/types/auth-user';
import { AuditAction } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PatientsService } from '../patients/patients.service';
import type { CreateEncounterDto } from './dto/create-encounter.dto';

@Injectable()
export class EncountersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly patients: PatientsService,
  ) {}

  async listForPatient(patientId: string) {
    await this.patients.ensureExists(patientId);
    return this.prisma.encounter.findMany({ where: { patientId }, orderBy: { admittedAt: 'desc' } });
  }

  async create(patientId: string, dto: CreateEncounterDto, user: AuthUser) {
    await this.patients.ensureExists(patientId);

    const admittedAt = new Date(dto.admittedAt);
    const dischargedAt = dto.dischargedAt ? new Date(dto.dischargedAt) : null;
    // A rule across two fields, so it lives here rather than in a single-field DTO decorator.
    if (dischargedAt && dischargedAt < admittedAt) {
      throw new BadRequestException('dischargedAt cannot be before admittedAt');
    }

    return this.prisma.$transaction(async (tx) => {
      const encounter = await tx.encounter.create({ data: { patientId, type: dto.type, admittedAt, dischargedAt } });
      await this.audit.log(
        { userId: user.id, action: AuditAction.CREATE, entity: 'Encounter', entityId: encounter.id },
        tx,
      );
      return encounter;
    });
  }
}
