import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { paginate } from '../../common/dto/pagination.dto';
import type { AuthUser } from '../../common/types/auth-user';
import { contentHash } from '../../common/utils/content-hash';
import { Prisma } from '../../generated/prisma/client';
import { AuditAction, NoteStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { PatientsService } from '../patients/patients.service';
import type { ListNotesQueryDto } from './dto/list-notes.query';
import { checkNoteText } from './note-text';
import {
  EXTRACT_NOTE_JOB,
  JOB_ATTEMPTS,
  JOB_BACKOFF_MS,
  type NoteJobData,
  NOTES_QUEUE,
} from './notes.constants';

export interface SubmitNoteInput {
  patientId: string;
  encounterId?: string;
  text: string;
}

export interface SubmitNoteResult {
  id: string;
  patientId: string;
  status: NoteStatus;
  /** true when this exact note was already uploaded for this patient: nothing new was created. */
  duplicate: boolean;
  statusUrl: string;
}

@Injectable()
export class NotesService {
  private readonly logger = new Logger(NotesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly patients: PatientsService,
    @InjectQueue(NOTES_QUEUE) private readonly queue: Queue<NoteJobData>,
  ) {}

  /**
   * Saves the note and queues it. Returns immediately: the slow LLM work happens in the worker.
   *
   * Idempotent: the same text for the same patient always maps to one note,
   * thanks to the UNIQUE (patient_id, content_hash) constraint.
   */
  async submit(input: SubmitNoteInput, user: AuthUser): Promise<SubmitNoteResult> {
    const text = checkNoteText(input.text);
    await this.patients.ensureExists(input.patientId);
    if (input.encounterId) await this.ensureEncounterBelongsToPatient(input.encounterId, input.patientId);

    const hash = contentHash(text);
    const existing = await this.findByHash(input.patientId, hash);
    if (existing) return this.duplicateResult(existing);

    let note: { id: string; patientId: string; status: NoteStatus };
    try {
      note = await this.prisma.$transaction(async (tx) => {
        const created = await tx.clinicalNote.create({
          data: {
            patientId: input.patientId,
            encounterId: input.encounterId,
            uploadedById: user.id,
            rawText: text,
            contentHash: hash,
          },
          select: { id: true, patientId: true, status: true },
        });
        await this.audit.log(
          { userId: user.id, action: AuditAction.CREATE, entity: 'ClinicalNote', entityId: created.id },
          tx,
        );
        return created;
      });
    } catch (error) {
      // Two identical uploads at the same moment: both passed the check above, the database
      // let only one insert win (P2002). The loser simply returns the winner's note.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.findByHash(input.patientId, hash);
        if (winner) return this.duplicateResult(winner);
      }
      throw error;
    }

    await this.enqueueSafely(note.id);
    return { ...note, duplicate: false, statusUrl: `/notes/${note.id}` };
  }

  /**
   * jobId = noteId: BullMQ refuses a second job with the same id while the first is still
   * waiting, delayed or running. So queueing the same note twice is harmless.
   */
  async enqueue(noteId: string): Promise<void> {
    await this.queue.add(
      EXTRACT_NOTE_JOB,
      { noteId },
      {
        jobId: noteId,
        attempts: JOB_ATTEMPTS,
        backoff: { type: 'exponential', delay: JOB_BACKOFF_MS },
        // The database holds the real state (status, lastError), so finished jobs can go.
        // This also frees the jobId, so a note can be queued again later (reprocess).
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async list(query: ListNotesQueryDto) {
    const where: Prisma.ClinicalNoteWhereInput = {
      ...(query.patientId && { patientId: query.patientId }),
      ...(query.status && { status: query.status }),
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.clinicalNote.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          status: true,
          model: true,
          attempts: true,
          createdAt: true,
          processedAt: true,
          patient: { select: { id: true, name: true, mrn: true } },
        },
      }),
      this.prisma.clinicalNote.count({ where }),
    ]);
    return paginate(rows, total, query);
  }

  async findOne(id: string) {
    const note = await this.prisma.clinicalNote.findUnique({
      where: { id },
      include: {
        patient: { select: { id: true, name: true, mrn: true } },
        uploadedBy: { select: { id: true, name: true } },
      },
    });
    if (!note) throw new NotFoundException('Note not found');
    return note;
  }

  /** Lets an admin try again after fixing the cause (e.g. a provider outage, a better model). */
  async reprocess(id: string, user: AuthUser) {
    const { count } = await this.prisma.clinicalNote.updateMany({
      where: { id, status: { in: [NoteStatus.NEEDS_REVIEW, NoteStatus.FAILED] } },
      data: { status: NoteStatus.PENDING, lastError: null, claimedAt: null },
    });
    if (count === 0) {
      await this.findOne(id); // 404 if it does not exist
      throw new ConflictException('Only notes in NEEDS_REVIEW or FAILED can be reprocessed');
    }
    await this.audit.log({ userId: user.id, action: AuditAction.UPDATE, entity: 'ClinicalNote', entityId: id, metadata: { action: 'reprocess' } });
    await this.enqueueSafely(id);
    return { id, status: NoteStatus.PENDING, statusUrl: `/notes/${id}` };
  }

  /**
   * The note is already saved; if Redis is down right now we must not tell the user the upload
   * failed. The note stays PENDING and the recovery sweep will queue it later.
   */
  private async enqueueSafely(noteId: string): Promise<void> {
    try {
      await this.enqueue(noteId);
    } catch (error) {
      this.logger.warn(`Could not queue note ${noteId}; the recovery sweep will retry: ${String(error)}`);
    }
  }

  private findByHash(patientId: string, hash: string) {
    return this.prisma.clinicalNote.findUnique({
      where: { patientId_contentHash: { patientId, contentHash: hash } },
      select: { id: true, patientId: true, status: true },
    });
  }

  private async duplicateResult(note: { id: string; patientId: string; status: NoteStatus }) {
    // If the first upload never made it into the queue, this second try fixes that.
    if (note.status === NoteStatus.PENDING) await this.enqueueSafely(note.id);
    return { ...note, duplicate: true, statusUrl: `/notes/${note.id}` };
  }

  private async ensureEncounterBelongsToPatient(encounterId: string, patientId: string) {
    const encounter = await this.prisma.encounter.findUnique({ where: { id: encounterId }, select: { patientId: true } });
    if (!encounter || encounter.patientId !== patientId) {
      throw new BadRequestException('encounterId does not belong to this patient');
    }
  }
}
