export const NOTES_QUEUE = 'notes';
export const EXTRACT_NOTE_JOB = 'extract-note';

export interface NoteJobData {
  noteId: string;
}

/**
 * How long a worker may hold a note in PROCESSING. Longer than the worst case of one job
 * (2 LLM calls x LLM_TIMEOUT_MS), so a live worker never loses its claim. After that,
 * the claim is treated as abandoned (worker crashed) and another worker may take the note.
 */
export const CLAIM_LEASE_MS = 5 * 60_000;

/** Technical failures (timeouts, provider down) are retried with growing delays: 5 s, 10 s, 20 s. */
export const JOB_ATTEMPTS = 3;
export const JOB_BACKOFF_MS = 5_000;

export const MIN_NOTE_LENGTH = 50;
export const MAX_NOTE_LENGTH = 50_000;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
