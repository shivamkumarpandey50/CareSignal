import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';
import type { Prisma } from '../../generated/prisma/client';
import { EncounterType, NoteStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';
import { extractionSchema } from '../llm/extraction.schema';
import { calculateRisk } from './risk-engine';
import { RISK_CONFIG, type RiskConfig } from './risk.config';
import {
  ASSESS_PATIENT_JOB,
  RISK_JOB_ATTEMPTS,
  RISK_JOB_BACKOFF_MS,
  RISK_QUEUE,
  RISK_WINDOW_DAYS,
  type RiskJobData,
} from './risk.constants';
import type { RiskInput } from './risk.types';

const DAY_MS = 24 * 60 * 60 * 1000;

const JOB_OPTIONS: JobsOptions = {
  attempts: RISK_JOB_ATTEMPTS,
  backoff: { type: 'exponential', delay: RISK_JOB_BACKOFF_MS },
  removeOnComplete: true,
  removeOnFail: true,
};

/**
 * Everything around the risk engine:
 *   load the inputs from Postgres -> calculateRisk (pure) -> save the result.
 * The engine itself (risk-engine.ts) knows nothing about the database, so it can be tested alone.
 */
@Injectable()
export class RiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: AlertsService,
    @InjectQueue(RISK_QUEUE) private readonly queue: Queue<RiskJobData>,
  ) {}

  /**
   * Scoring runs as its own job, not inside the note job. If scoring fails, the note stays
   * PROCESSED (its data is already saved) and only the scoring is retried.
   */
  async enqueue(data: RiskJobData): Promise<void> {
    await this.queue.add(ASSESS_PATIENT_JOB, data, {
      ...JOB_OPTIONS,
      // One note is scored once, even if this is called twice for it. Manual requests always run.
      ...(data.noteId && { jobId: `note-${data.noteId}` }),
    });
  }

  /** Queues every patient, e.g. after the rules (risk.config.ts) changed. Returns how many. */
  async enqueueAll(requestedById: string): Promise<number> {
    const patients = await this.prisma.patient.findMany({ select: { id: true } });
    await this.queue.addBulk(
      patients.map(({ id }) => ({
        name: ASSESS_PATIENT_JOB,
        data: { patientId: id, requestedById },
        opts: JOB_OPTIONS,
      })),
    );
    return patients.length;
  }

  /** Calculates and saves a new RiskAssessment, copies it to the patient row, and raises an alert if needed. */
  async assess(patientId: string, config: RiskConfig = RISK_CONFIG) {
    // Taken BEFORE reading the data: this is the moment the score describes.
    const assessedAt = new Date();
    const input = await this.loadInput(patientId, assessedAt);
    const result = calculateRisk(input, config);

    const { assessment, alertChange } = await this.prisma.$transaction(async (tx) => {
      const assessment = await tx.riskAssessment.create({
        data: {
          patientId,
          score: result.score,
          tier: result.tier,
          factors: result.factors as unknown as Prisma.InputJsonValue,
          engineVersion: config.version,
          createdAt: assessedAt,
        },
      });

      // Newer-only update. Two jobs for the same patient can finish in any order; a job that
      // read older data must not overwrite the score of a job that read newer data.
      const { count: isCurrent } = await tx.patient.updateMany({
        where: { id: patientId, OR: [{ riskUpdatedAt: null }, { riskUpdatedAt: { lte: assessedAt } }] },
        data: { currentRiskTier: result.tier, currentRiskScore: result.score, riskUpdatedAt: assessedAt },
      });

      // Alerts follow the patient's CURRENT risk: an assessment that is already out of date
      // (a newer one is saved) raises nothing. Same transaction: assessment and alert together.
      const alertChange = isCurrent ? await this.alerts.evaluate(tx, assessment, assessedAt) : null;
      return { assessment, alertChange };
    });

    await this.alerts.afterCommit(alertChange);
    return assessment;
  }

  /** Reads everything the engine needs in one transaction, so all parts describe the same moment. */
  async loadInput(patientId: string, now: Date): Promise<RiskInput> {
    const since = new Date(now.getTime() - RISK_WINDOW_DAYS * DAY_MS);

    const [patient, recentVitals, admissionsLast30Days, overdueFollowUps, latestNote] =
      await this.prisma.$transaction([
        this.prisma.patient.findUniqueOrThrow({ where: { id: patientId }, select: { age: true, conditions: true } }),
        // Newest first, so the first row of each type is its latest value. Uses the vitals index.
        this.prisma.vital.findMany({
          where: { patientId, recordedAt: { gte: since } },
          orderBy: { recordedAt: 'desc' },
          select: { type: true, value: true },
          take: 200,
        }),
        this.prisma.encounter.count({
          where: {
            patientId,
            type: { in: [EncounterType.INPATIENT, EncounterType.EMERGENCY] },
            admittedAt: { gte: since },
          },
        }),
        // Same rule as the (completed_at, due_date) index: not completed and due in the past.
        this.prisma.followUp.count({ where: { patientId, completedAt: null, dueDate: { lt: now } } }),
        this.prisma.clinicalNote.findFirst({
          where: { patientId, status: NoteStatus.PROCESSED },
          orderBy: { processedAt: 'desc' },
          select: { extracted: true },
        }),
      ]);

    const latestVitals: RiskInput['latestVitals'] = {};
    for (const vital of recentVitals) {
      latestVitals[vital.type] ??= vital.value;
    }

    return {
      age: patient.age,
      conditions: patient.conditions,
      latestVitals,
      admissionsLast30Days,
      overdueFollowUps,
      redFlags: redFlagsFrom(latestNote?.extracted),
    };
  }
}

/** `extracted` is JSON from the database: check it again instead of trusting its shape. */
function redFlagsFrom(extracted: Prisma.JsonValue | undefined): string[] {
  if (!extracted || typeof extracted !== 'object' || Array.isArray(extracted)) return [];
  const parsed = extractionSchema.shape.redFlags.safeParse(extracted.redFlags);
  return parsed.success ? parsed.data : [];
}
