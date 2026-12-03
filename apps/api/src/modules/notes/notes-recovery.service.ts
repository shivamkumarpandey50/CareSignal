import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema';
import { NoteStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { CLAIM_LEASE_MS } from './notes.constants';
import { NotesService } from './notes.service';

/**
 * Safety net for the "dual write" problem: saving a note (Postgres) and queueing it (Redis)
 * are two separate systems, so one can succeed while the other fails, or the process can crash
 * in between. Every minute (and at startup) we re-queue:
 *   - notes still PENDING (saved but maybe never queued), and
 *   - notes stuck in PROCESSING longer than the lease (their worker died).
 * Queueing twice is harmless because jobId = noteId.
 */
@Injectable()
export class NotesRecoveryService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(NotesRecoveryService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notes: NotesService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), this.config.get('NOTES_SWEEP_INTERVAL_MS', { infer: true }));
    this.timer.unref(); // never keep the process alive just for this timer
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async sweep(): Promise<number> {
    try {
      const staleClaim = new Date(Date.now() - CLAIM_LEASE_MS);
      const notes = await this.prisma.clinicalNote.findMany({
        where: {
          OR: [
            { status: NoteStatus.PENDING },
            { status: NoteStatus.PROCESSING, claimedAt: { lt: staleClaim } },
          ],
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      for (const note of notes) await this.notes.enqueue(note.id);
      if (notes.length > 0) this.logger.log(`Recovery sweep queued ${notes.length} note(s)`);
      return notes.length;
    } catch (error) {
      // A failed sweep must never crash the api; the next sweep will try again.
      this.logger.warn(`Recovery sweep failed: ${String(error)}`);
      return 0;
    }
  }
}
