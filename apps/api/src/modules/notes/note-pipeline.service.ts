import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { NoteStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import type { Extraction } from '../llm/extraction.schema';
import { ExtractionService } from '../llm/extraction.service';
import { MaskingService } from '../masking/masking.service';
import { RiskService } from '../risk/risk.service';
import { CLAIM_LEASE_MS } from './notes.constants';

export type PipelineOutcome = 'skipped' | 'processed' | 'needs_review';

/**
 * The work done for one note, in order:
 *   1. claim   - PENDING -> PROCESSING, atomically, so only one worker ever processes it
 *   2. mask    - replace name / MRN / phone before any text leaves our system
 *   3. extract - LLM -> JSON -> Zod validation (one retry with the error)
 *   4. unmask  - put identifiers back into the validated result
 *   5. save    - note + vitals + follow-up in one transaction
 *   6. risk    - queue a risk scoring job for the patient (risk module)
 *
 * Kept separate from the BullMQ processor so it can be tested without a queue.
 */
@Injectable()
export class NotePipelineService {
  private readonly logger = new Logger(NotePipelineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly masking: MaskingService,
    private readonly extraction: ExtractionService,
    private readonly risk: RiskService,
  ) {}

  async run(noteId: string, opts: { isLastAttempt: boolean }): Promise<PipelineOutcome> {
    if (!(await this.claim(noteId))) {
      this.logger.log(`Note ${noteId} skipped: already processed or claimed by another worker`);
      return 'skipped';
    }

    try {
      const note = await this.prisma.clinicalNote.findUniqueOrThrow({
        where: { id: noteId },
        include: {
          patient: { select: { name: true, mrn: true, phone: true } },
          encounter: { select: { dischargedAt: true } },
        },
      });

      const masked = this.masking.mask(note.rawText, note.patient);
      const result = await this.extraction.extract(masked.text);

      if (!result.ok) {
        await this.prisma.clinicalNote.update({
          where: { id: noteId },
          data: {
            status: NoteStatus.NEEDS_REVIEW,
            model: result.model,
            claimedAt: null,
            lastError: `${result.error}\n--- last model output ---\n${result.lastOutput.slice(0, 4000)}`,
          },
        });
        this.logger.warn(`Note ${noteId} needs review after ${result.attempts} invalid answers`);
        return 'needs_review';
      }

      const data = this.masking.unmask(result.data, masked.tokens);
      const recordedAt = note.encounter?.dischargedAt ?? note.createdAt;
      await this.save(noteId, note.patientId, recordedAt, data, result.model);
      this.logger.log(`Note ${noteId} processed (${data.vitals.length} vitals, model ${result.model})`);

      await this.queueRiskAssessment(note.patientId, noteId);
      return 'processed';
    } catch (error) {
      // Technical failure. Release the claim so the next attempt can take it.
      // On the last attempt, mark FAILED so it is visible and can be reprocessed by an admin.
      await this.prisma.clinicalNote.update({
        where: { id: noteId },
        data: {
          status: opts.isLastAttempt ? NoteStatus.FAILED : NoteStatus.PENDING,
          claimedAt: null,
          lastError: error instanceof Error ? error.message : String(error),
        },
      });
      throw error; // BullMQ sees the failure and schedules the retry
    }
  }

  /**
   * One UPDATE with the condition in the WHERE clause. Postgres locks the row, so if two
   * workers race, the second one re-checks the WHERE after the first commits, finds the status
   * is no longer PENDING, and updates 0 rows. No separate SELECT-then-UPDATE gap.
   */
  async claim(noteId: string): Promise<boolean> {
    const now = new Date();
    const { count } = await this.prisma.clinicalNote.updateMany({
      where: {
        id: noteId,
        OR: [
          { status: NoteStatus.PENDING },
          // A claim older than the lease means its worker died; take it over.
          { status: NoteStatus.PROCESSING, claimedAt: { lt: new Date(now.getTime() - CLAIM_LEASE_MS) } },
        ],
      },
      data: { status: NoteStatus.PROCESSING, claimedAt: now, attempts: { increment: 1 } },
    });
    return count === 1;
  }

  private async save(noteId: string, patientId: string, recordedAt: Date, data: Extraction, model: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.clinicalNote.update({
        where: { id: noteId },
        data: {
          status: NoteStatus.PROCESSED,
          extracted: data as unknown as Prisma.InputJsonValue,
          model,
          lastError: null,
          claimedAt: null,
          processedAt: new Date(),
        },
      });

      if (data.vitals.length > 0) {
        await tx.vital.createMany({
          data: data.vitals.map((vital) => ({ ...vital, patientId, sourceNoteId: noteId, recordedAt })),
        });
      }

      if (data.followUpDate) {
        await this.addFollowUpIfMissing(tx, patientId, data.followUpDate);
      }
    });
  }

  /**
   * The new vitals and red flags change the patient's risk, so score the patient again.
   * Errors are only logged: the note is already PROCESSED, and the outer catch must not turn it
   * back into PENDING. A doctor or admin can still ask for a new score (POST .../risk/recalculate).
   */
  private async queueRiskAssessment(patientId: string, noteId: string) {
    try {
      await this.risk.enqueue({ patientId, noteId });
    } catch (error) {
      this.logger.error(`Could not queue risk scoring for note ${noteId}: ${(error as Error).message}`);
    }
  }

  /** The follow-up may already exist (entered by staff); never create the same day twice. */
  private async addFollowUpIfMissing(tx: Prisma.TransactionClient, patientId: string, isoDate: string) {
    const dayStart = new Date(`${isoDate}T00:00:00.000Z`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const existing = await tx.followUp.findFirst({
      where: { patientId, dueDate: { gte: dayStart, lt: dayEnd } },
      select: { id: true },
    });
    if (!existing) {
      await tx.followUp.create({ data: { patientId, dueDate: dayStart, reason: 'From discharge note' } });
    }
  }
}
