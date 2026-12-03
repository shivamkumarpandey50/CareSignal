import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { NotePipelineService, type PipelineOutcome } from './note-pipeline.service';
import { type NoteJobData, NOTES_QUEUE } from './notes.constants';

/**
 * The BullMQ worker. It runs inside the api process for simplicity; to scale, the same
 * code can run in a separate container that starts only this module.
 * Concurrency 3: up to three notes are sent to the LLM at the same time per process.
 */
@Processor(NOTES_QUEUE, { concurrency: 3 })
export class NotesProcessor extends WorkerHost {
  constructor(private readonly pipeline: NotePipelineService) {
    super();
  }

  async process(job: Job<NoteJobData>): Promise<PipelineOutcome> {
    // attemptsMade counts the attempts that already failed, so this one is number attemptsMade + 1.
    const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    return this.pipeline.run(job.data.noteId, { isLastAttempt });
  }
}
