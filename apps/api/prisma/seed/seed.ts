import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fakerEN_IN as faker } from '@faker-js/faker';
import { PrismaPg } from '@prisma/adapter-pg';
import { Queue } from 'bullmq';
import { config } from 'dotenv';
import { contentHash } from '../../src/common/utils/content-hash';
import { PrismaClient } from '../../src/generated/prisma/client';
import { NoteStatus, Role } from '../../src/generated/prisma/enums';
import {
  ASSESS_PATIENT_JOB,
  RISK_JOB_ATTEMPTS,
  RISK_JOB_BACKOFF_MS,
  RISK_QUEUE,
  type RiskJobData,
} from '../../src/modules/risk/risk.constants';
import { NOTE_CASES, type RiskProfile } from './notes/cases';
import { buildPatient } from './patients.factory';
import { seedUsers } from './users.seed';

// Run with: pnpm db:seed          (always wipes and re-seeds)
//           prisma db seed -- --if-empty   (seeds only an empty database; used by Docker)
// Fills all CareSignal tables with SYNTHETIC data. Never point this at a real database.

config({ path: ['.env', '../../.env'], quiet: true });

const PATIENT_COUNT = 50;

async function main(): Promise<void> {
  // A real production database must never be filled with demo data. The public demo server is the
  // one exception: it holds only synthetic data and says so explicitly (docker-compose.prod.yml).
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to seed: NODE_ENV is production (set ALLOW_DEMO_SEED=true for a synthetic demo server).');
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  // Fixed seed: the same names, ages and vitals on every run, which makes demos repeatable.
  faker.seed(42);
  const now = new Date();

  try {
    // Docker passes --if-empty so restarting the stack never wipes data you created during a demo.
    if (process.argv.includes('--if-empty') && (await prisma.user.count()) > 0) {
      console.log('Database already has data; skipping seed (--if-empty).');
      return;
    }

    await clearDatabase(prisma);

    const users = await seedUsers(prisma, process.env.SEED_USER_PASSWORD ?? 'Demo@12345');
    const coordinator = users.find((user) => user.role === Role.COORDINATOR);

    const profileCounts: Record<RiskProfile, number> = { HIGH: 0, MEDIUM: 0, LOW: 0 };
    let noteCount = 0;

    for (let i = 0; i < PATIENT_COUNT; i++) {
      // The first 15 patients get a discharge note; the rest get a profile from a simple spread.
      const noteCase = NOTE_CASES[i];
      const profile = noteCase?.profile ?? spreadProfile(i);
      profileCounts[profile]++;

      const patient = await prisma.patient.create({
        data: buildPatient(i, { profile, conditions: noteCase?.conditions, ageRange: noteCase?.ageRange }, now),
        include: {
          encounters: { orderBy: { admittedAt: 'desc' }, take: 1 },
          followUps: { orderBy: { dueDate: 'desc' }, take: 1 },
        },
      });

      if (!noteCase) continue;

      const encounter = patient.encounters[0];
      const template = await readFile(path.join(__dirname, 'notes', noteCase.file), 'utf8');
      const rawText = fillTemplate(template, {
        NAME: patient.name,
        MRN: patient.mrn,
        AGE: String(patient.age),
        SEX: patient.sex === 'MALE' ? 'Male' : 'Female',
        PHONE: patient.phone ?? 'not recorded',
        ADMIT_DATE: formatDate(encounter.admittedAt),
        DISCHARGE_DATE: formatDate(encounter.dischargedAt ?? encounter.admittedAt),
        FOLLOWUP_DATE: formatDate(patient.followUps[0].dueDate),
      });

      // PENDING: the note pipeline (M3) will pick these up and extract structured data.
      await prisma.clinicalNote.create({
        data: {
          patientId: patient.id,
          encounterId: encounter.id,
          uploadedById: coordinator?.id,
          rawText,
          contentHash: contentHash(rawText),
          status: NoteStatus.PENDING,
        },
      });
      noteCount++;
    }

    const [encounters, vitals, followUps, overdue] = await Promise.all([
      prisma.encounter.count(),
      prisma.vital.count(),
      prisma.followUp.count(),
      prisma.followUp.count({ where: { completedAt: null, dueDate: { lt: now } } }),
    ]);

    console.log('Seed complete (synthetic data):');
    console.table({
      users: users.length,
      patients: PATIENT_COUNT,
      'patients (HIGH / MEDIUM / LOW profile)': `${profileCounts.HIGH} / ${profileCounts.MEDIUM} / ${profileCounts.LOW}`,
      encounters,
      vitals,
      followUps,
      'follow-ups overdue': overdue,
      'notes (PENDING)': noteCount,
    });
    // Patients with a note are scored after the note is processed. Score the others now,
    // so the dashboard is not full of "Not scored" on first start.
    const withoutNotes = await prisma.patient.findMany({ where: { notes: { none: {} } }, select: { id: true } });
    await queueRiskJobs(withoutNotes.map((patient) => patient.id));

    console.log(`Log in as admin@caresignal.test, doctor@caresignal.test or coordinator@caresignal.test.`);
  } finally {
    await prisma.$disconnect();
  }
}

/**
 * Puts risk jobs on the same queue the api's worker reads. The seed does not score by itself:
 * the scoring rules live in one place (the worker), so a seeded score is a real score.
 * If Redis is down the seed still succeeds; use "Recalculate risk" later.
 */
async function queueRiskJobs(patientIds: string[]): Promise<void> {
  const queue = new Queue<RiskJobData>(RISK_QUEUE, {
    connection: { url: process.env.REDIS_URL ?? 'redis://localhost:6379', maxRetriesPerRequest: 1 },
  });
  queue.on('error', () => undefined); // the failure is reported below, once
  try {
    await queue.addBulk(
      patientIds.map((patientId) => ({
        name: ASSESS_PATIENT_JOB,
        data: { patientId },
        opts: { attempts: RISK_JOB_ATTEMPTS, backoff: { type: 'exponential', delay: RISK_JOB_BACKOFF_MS } },
      })),
    );
    console.log(`Queued risk scoring for ${patientIds.length} patients without notes (the api worker scores them).`);
  } catch (error) {
    console.warn(`Could not queue risk scoring (is Redis running?): ${(error as Error).message}`);
  } finally {
    await queue.close();
  }
}

/** Deletes children before parents so no foreign key is violated. */
async function clearDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$transaction([
    prisma.auditLog.deleteMany(),
    prisma.alert.deleteMany(),
    prisma.riskAssessment.deleteMany(),
    prisma.vital.deleteMany(),
    prisma.followUp.deleteMany(),
    prisma.clinicalNote.deleteMany(),
    prisma.encounter.deleteMany(),
    prisma.patient.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}

/** Roughly 20% HIGH, 25% MEDIUM, 55% LOW. */
function spreadProfile(index: number): RiskProfile {
  if (index % 5 === 0) return 'HIGH';
  if (index % 3 === 0) return 'MEDIUM';
  return 'LOW';
}

function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
