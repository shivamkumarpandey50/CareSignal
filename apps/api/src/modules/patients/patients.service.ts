import { Injectable, NotFoundException } from '@nestjs/common';
import { paginate } from '../../common/dto/pagination.dto';
import type { AuthUser } from '../../common/types/auth-user';
import type { Prisma } from '../../generated/prisma/client';
import { AlertStatus, AuditAction } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { CreatePatientDto } from './dto/create-patient.dto';
import type { ListPatientsQueryDto } from './dto/list-patients.query';

// The list view returns only what a list needs. Phone is left out on purpose:
// "minimum necessary" access, a core rule when handling health data.
const LIST_SELECT = {
  id: true,
  mrn: true,
  name: true,
  age: true,
  sex: true,
  conditions: true,
  currentRiskTier: true,
  currentRiskScore: true,
  riskUpdatedAt: true,
} as const satisfies Prisma.PatientSelect;

@Injectable()
export class PatientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListPatientsQueryDto) {
    const where: Prisma.PatientWhereInput = {
      ...(query.tier && { currentRiskTier: query.tier }),
      ...(query.search && {
        OR: [
          { name: { contains: query.search, mode: 'insensitive' } },
          { mrn: { contains: query.search, mode: 'insensitive' } },
        ],
      }),
    };

    // One transaction so the page and the total count see the same data.
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.patient.findMany({
        where,
        select: LIST_SELECT,
        // Highest risk first; patients not scored yet go last.
        orderBy: [{ currentRiskScore: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.patient.count({ where }),
    ]);

    return paginate(rows, total, query);
  }

  /** Patient header for the patient page: details, latest risk, next follow-up, latest vitals. */
  async findOne(id: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id },
      include: {
        riskAssessments: { orderBy: { createdAt: 'desc' }, take: 1 },
        followUps: { where: { completedAt: null }, orderBy: { dueDate: 'asc' }, take: 1 },
        _count: { select: { notes: true, alerts: { where: { status: AlertStatus.OPEN } } } },
      },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    const { riskAssessments, followUps, _count, ...details } = patient;
    return {
      ...details,
      latestRisk: riskAssessments[0] ?? null,
      nextFollowUp: followUps[0] ?? null, // may already be overdue
      openAlertCount: _count.alerts,
      noteCount: _count.notes,
      latestVitals: await this.latestVitals(id),
    };
  }

  /** Everything the patient timeline needs, newest first. Note text is not included. */
  async timeline(id: string) {
    await this.ensureExists(id);

    const [encounters, notes, vitals, riskAssessments, followUps] = await this.prisma.$transaction([
      this.prisma.encounter.findMany({ where: { patientId: id }, orderBy: { admittedAt: 'desc' } }),
      this.prisma.clinicalNote.findMany({
        where: { patientId: id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, encounterId: true, status: true, model: true, createdAt: true, processedAt: true },
      }),
      this.prisma.vital.findMany({ where: { patientId: id }, orderBy: { recordedAt: 'desc' }, take: 500 }),
      this.prisma.riskAssessment.findMany({ where: { patientId: id }, orderBy: { createdAt: 'desc' } }),
      this.prisma.followUp.findMany({ where: { patientId: id }, orderBy: { dueDate: 'desc' } }),
    ]);

    return { encounters, notes, vitals, riskAssessments, followUps };
  }

  async create(dto: CreatePatientDto, user: AuthUser) {
    // Patient and its audit row are saved together, or not at all.
    return this.prisma.$transaction(async (tx) => {
      const patient = await tx.patient.create({ data: { ...dto, conditions: dto.conditions ?? [] } });
      await this.audit.log(
        { userId: user.id, action: AuditAction.CREATE, entity: 'Patient', entityId: patient.id },
        tx,
      );
      return patient;
    });
  }

  async ensureExists(id: string): Promise<void> {
    const found = await this.prisma.patient.findUnique({ where: { id }, select: { id: true } });
    if (!found) throw new NotFoundException('Patient not found');
  }

  /** The most recent value of each vital type, e.g. latest SpO2, latest systolic BP. */
  private async latestVitals(patientId: string) {
    // Recent rows only, then keep the first (newest) one per type.
    // Uses the (patient_id, type, recorded_at DESC) index.
    const recent = await this.prisma.vital.findMany({
      where: { patientId },
      orderBy: { recordedAt: 'desc' },
      take: 100,
    });
    const latest = new Map<string, (typeof recent)[number]>();
    for (const vital of recent) {
      if (!latest.has(vital.type)) latest.set(vital.type, vital);
    }
    return [...latest.values()];
  }
}
