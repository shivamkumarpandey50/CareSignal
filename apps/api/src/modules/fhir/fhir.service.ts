import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../../common/types/auth-user';
import type { Prisma } from '../../generated/prisma/client';
import { AuditAction } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RiskService } from '../risk/risk.service';
import { type PlannedPatient, planImport, type SkippedResource } from './fhir-mapper';
import { bundleSchema } from './fhir.schema';

export interface ImportedPatient {
  id: string;
  mrn: string;
  created: boolean;
  encountersCreated: number;
  vitalsCreated: number;
  conditionsAdded: number;
}

export interface ImportReport {
  patients: { created: number; updated: number };
  encounters: { created: number; alreadyImported: number };
  vitals: { created: number; alreadyImported: number };
  conditionsAdded: number;
  /** Patients whose score may have changed, so a new risk assessment was queued. */
  riskAssessmentsQueued: number;
  importedPatients: ImportedPatient[];
  skipped: SkippedResource[];
}

/** Big enough for 1000 entries with many patients; the default 5 s is for small writes. */
const IMPORT_TRANSACTION_TIMEOUT_MS = 30_000;

@Injectable()
export class FhirService {
  private readonly logger = new Logger(FhirService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly risk: RiskService,
  ) {}

  /**
   * 1. Check the envelope (400 if it is not a usable Bundle).
   * 2. Map it to a plan (pure, see fhir-mapper.ts).
   * 3. Save the plan in ONE transaction: all of it, or nothing.
   * 4. After the commit, queue a risk assessment for each patient whose data changed.
   */
  async import(body: unknown, user: AuthUser): Promise<ImportReport> {
    const parsed = bundleSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.slice(0, 10).map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`),
      );
    }

    const plan = planImport(parsed.data, new Date());

    // Sorted by MRN so two imports always take the locks in the same order and cannot deadlock.
    const ordered = [...plan.patients].sort((a, b) => a.mrn.localeCompare(b.mrn));

    const imported = await this.prisma.$transaction(
      async (tx) => {
        const results: ImportedPatient[] = [];
        for (const planned of ordered) {
          // Two imports of the same patient at the same moment would both see "no patient yet" and both
          // try to create it. The lock makes the second one wait, and then it sees the first one's row.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`fhir-mrn:${planned.mrn}`}::text))`;
          results.push(await this.savePatient(tx, planned, user));
        }
        return results;
      },
      { timeout: IMPORT_TRANSACTION_TIMEOUT_MS },
    );

    // Only after the commit: a worker that started earlier would not see the new rows yet.
    const changed = imported.filter(
      (p) => p.created || p.encountersCreated > 0 || p.vitalsCreated > 0 || p.conditionsAdded > 0,
    );
    let riskAssessmentsQueued = 0;
    for (const patient of changed) {
      try {
        await this.risk.enqueue({ patientId: patient.id, requestedById: user.id });
        riskAssessmentsQueued += 1;
      } catch (error) {
        // The data is saved; only the score is late. "Recalculate" on the patient page fixes it.
        this.logger.warn(`Could not queue a risk assessment after import: ${(error as Error).message}`);
      }
    }

    const sum = (pick: (p: ImportedPatient) => number) => imported.reduce((total, p) => total + pick(p), 0);
    const plannedEncounters = plan.patients.reduce((total, p) => total + p.encounters.length, 0);
    const plannedVitals = plan.patients.reduce((total, p) => total + p.vitals.length, 0);

    return {
      patients: { created: imported.filter((p) => p.created).length, updated: imported.filter((p) => !p.created).length },
      encounters: { created: sum((p) => p.encountersCreated), alreadyImported: plannedEncounters - sum((p) => p.encountersCreated) },
      vitals: { created: sum((p) => p.vitalsCreated), alreadyImported: plannedVitals - sum((p) => p.vitalsCreated) },
      conditionsAdded: sum((p) => p.conditionsAdded),
      riskAssessmentsQueued,
      importedPatients: imported,
      skipped: plan.skipped,
    };
  }

  private async savePatient(
    tx: Prisma.TransactionClient,
    planned: PlannedPatient,
    user: AuthUser,
  ): Promise<ImportedPatient> {
    const existing = await tx.patient.findUnique({ where: { mrn: planned.mrn }, select: { id: true, conditions: true } });

    let patientId: string;
    let conditionsAdded: number;
    if (existing) {
      // FHIR is the source of truth for demographics. Conditions are added, never removed:
      // one bundle is rarely the full history, so a condition missing from it is not "cured".
      const added = planned.conditions.filter((c) => !existing.conditions.includes(c));
      await tx.patient.update({
        where: { id: existing.id },
        data: {
          name: planned.name,
          age: planned.age,
          sex: planned.sex,
          ...(planned.phone && { phone: planned.phone }),
          ...(added.length > 0 && { conditions: [...existing.conditions, ...added].sort() }),
        },
      });
      patientId = existing.id;
      conditionsAdded = added.length;
    } else {
      const created = await tx.patient.create({
        data: {
          mrn: planned.mrn,
          name: planned.name,
          age: planned.age,
          sex: planned.sex,
          phone: planned.phone,
          conditions: planned.conditions,
        },
        select: { id: true },
      });
      patientId = created.id;
      conditionsAdded = planned.conditions.length;
    }

    // ON CONFLICT (external_id) DO NOTHING: rows from an earlier import of the same bundle are skipped.
    const encounters = await tx.encounter.createMany({
      data: planned.encounters.map((e) => ({ ...e, patientId })),
      skipDuplicates: true,
    });
    const vitals = await tx.vital.createMany({
      data: planned.vitals.map((v) => ({ ...v, patientId })),
      skipDuplicates: true,
    });

    const result: ImportedPatient = {
      id: patientId,
      mrn: planned.mrn,
      created: !existing,
      encountersCreated: encounters.count,
      vitalsCreated: vitals.count,
      conditionsAdded,
    };

    // Counts only: the audit log never holds the clinical values themselves.
    await this.audit.log(
      {
        userId: user.id,
        action: existing ? AuditAction.UPDATE : AuditAction.CREATE,
        entity: 'Patient',
        entityId: patientId,
        metadata: {
          source: 'fhir-import',
          encountersCreated: result.encountersCreated,
          vitalsCreated: result.vitalsCreated,
          conditionsAdded,
        },
      },
      tx,
    );
    return result;
  }
}
