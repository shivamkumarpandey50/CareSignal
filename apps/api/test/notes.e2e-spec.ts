import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { LLM_PROVIDER, type LlmProvider } from '../src/modules/llm/llm-provider';
import { MOCK_ALWAYS_INVALID, MOCK_INVALID_ONCE } from '../src/modules/llm/providers/mock-llm.provider';
import { PrismaService } from '../src/prisma/prisma.service';

// Full pipeline with the real queue and worker (needs Postgres + Redis running and LLM_PROVIDER=mock):
// upload -> BullMQ job -> mask -> mock LLM -> Zod -> saved data.
// Notes created here are deleted again in afterAll.

const FOLLOW_UP = '15 Jan 2031'; // far away, so we can find and delete the follow-up it creates

function noteText(marker: string, extra = ''): string {
  return `SYNTHETIC DISCHARGE SUMMARY - E2E TEST ${marker}
Patient: {{NAME}}    MRN: {{MRN}}    Phone: {{PHONE}}

Diagnosis: Community-acquired pneumonia. Type 2 diabetes mellitus.

Vitals at discharge: SpO2 90% on room air, BP 150/88 mmHg, HR 101 bpm, RR 22/min, Temp 37.8 C.

Discharge medications:
- Amoxicillin-clavulanate 625 mg twice daily for 5 days
- Metformin 500 mg twice daily

Concerns: Low oxygen at discharge. Lives alone.

Follow-up: Medicine clinic on ${FOLLOW_UP}. ${extra}`;
}

describe('Note pipeline (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let llm: LlmProvider;
  let coordinatorToken: string;
  let doctorToken: string;
  let patient: { id: string; name: string; mrn: string; phone: string | null };
  const createdNoteIds: string[] = [];

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const withIdentity = (text: string) =>
    text.replace('{{NAME}}', patient.name).replace('{{MRN}}', patient.mrn).replace('{{PHONE}}', patient.phone ?? '');

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD ?? 'Demo@12345' });
    return res.body.accessToken as string;
  }

  async function submit(text: string) {
    const res = await request(app.getHttpServer())
      .post('/notes')
      .set(auth(coordinatorToken))
      .send({ patientId: patient.id, text: withIdentity(text) });
    if (res.body.id) createdNoteIds.push(res.body.id);
    return res;
  }

  /** Polls GET /notes/:id until the status is final, like the web app will. */
  async function waitForFinalStatus(id: string): Promise<{ status: string; [key: string]: unknown }> {
    for (let i = 0; i < 60; i++) {
      const res = await request(app.getHttpServer()).get(`/notes/${id}`).set(auth(coordinatorToken));
      if (!['PENDING', 'PROCESSING'].includes(res.body.status)) return res.body;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Note ${id} did not finish in time`);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    llm = app.get(LLM_PROVIDER);
    coordinatorToken = await login('coordinator@caresignal.test');
    doctorToken = await login('doctor@caresignal.test');
    patient = await prisma.patient.findFirstOrThrow({
      where: { phone: { not: null } },
      select: { id: true, name: true, mrn: true, phone: true },
    });
  });

  afterAll(async () => {
    await prisma.vital.deleteMany({ where: { sourceNoteId: { in: createdNoteIds } } });
    await prisma.clinicalNote.deleteMany({ where: { id: { in: createdNoteIds } } });
    await prisma.followUp.deleteMany({
      where: { patientId: patient.id, dueDate: new Date('2031-01-15T00:00:00.000Z') },
    });
    await app.close();
  });

  it('accepts a note (202), processes it in the background and saves the extracted data', async () => {
    const spy = jest.spyOn(llm, 'completeJson');

    const res = await submit(noteText(`happy-${Date.now()}`));
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ status: 'PENDING', duplicate: false, statusUrl: `/notes/${res.body.id}` });

    const note = await waitForFinalStatus(res.body.id);
    expect(note).toMatchObject({ status: 'PROCESSED', model: 'mock-extractor-v1' });
    expect(note.extracted).toMatchObject({ followUpDate: '2031-01-15', redFlags: ['Low oxygen at discharge', 'Lives alone'] });

    // Vitals are saved and linked back to the note they came from.
    const vitals = await prisma.vital.findMany({ where: { sourceNoteId: res.body.id } });
    expect(vitals).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'SPO2', value: 90 })]));

    // The follow-up date from the note became a FollowUp row.
    const followUp = await prisma.followUp.findFirst({
      where: { patientId: patient.id, dueDate: new Date('2031-01-15T00:00:00.000Z') },
    });
    expect(followUp).not.toBeNull();

    // Masking: the text the LLM received had no direct identifiers.
    const sentToLlm = spy.mock.calls.map(([req]) => req.user).find((u) => u.includes('E2E TEST happy'));
    expect(sentToLlm).toBeDefined();
    for (const identifier of [patient.name, patient.mrn, patient.phone!]) {
      expect(sentToLlm).not.toContain(identifier);
    }
    expect(sentToLlm).toContain('[PATIENT_NAME_1]');
    spy.mockRestore();
  });

  it('is idempotent: the same note again returns the same id and creates nothing', async () => {
    const text = noteText(`dup-${Date.now()}`);
    const first = await submit(text);
    const second = await submit(text);

    expect(second.status).toBe(202);
    expect(second.body).toMatchObject({ id: first.body.id, duplicate: true });
    expect(await prisma.clinicalNote.count({ where: { id: first.body.id } })).toBe(1);
  });

  it('retries once with the validation error, then succeeds', async () => {
    const res = await submit(noteText(`retry-${Date.now()}`, MOCK_INVALID_ONCE));
    const note = await waitForFinalStatus(res.body.id);
    expect(note.status).toBe('PROCESSED');
  });

  it('marks the note NEEDS_REVIEW when the output is invalid twice', async () => {
    const res = await submit(noteText(`invalid-${Date.now()}`, MOCK_ALWAYS_INVALID));
    const note = await waitForFinalStatus(res.body.id);

    expect(note.status).toBe('NEEDS_REVIEW');
    expect(note.lastError).toEqual(expect.stringContaining('expected array'));
    expect(await prisma.vital.count({ where: { sourceNoteId: res.body.id } })).toBe(0);
  });

  it('accepts a .txt upload as multipart/form-data', async () => {
    const res = await request(app.getHttpServer())
      .post('/notes/upload')
      .set(auth(coordinatorToken))
      .field('patientId', patient.id)
      .attach('file', Buffer.from(withIdentity(noteText(`upload-${Date.now()}`))), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });
    if (res.body.id) createdNoteIds.push(res.body.id);

    expect(res.status).toBe(202);
    expect((await waitForFinalStatus(res.body.id)).status).toBe('PROCESSED');
  });

  it('rejects unsupported files, too-short notes and doctors uploading', async () => {
    const image = await request(app.getHttpServer())
      .post('/notes/upload')
      .set(auth(coordinatorToken))
      .field('patientId', patient.id)
      .attach('file', Buffer.from('fake'), { filename: 'scan.png', contentType: 'image/png' });
    const tooShort = await request(app.getHttpServer())
      .post('/notes')
      .set(auth(coordinatorToken))
      .send({ patientId: patient.id, text: 'too short' });
    const asDoctor = await request(app.getHttpServer())
      .post('/notes')
      .set(auth(doctorToken))
      .send({ patientId: patient.id, text: noteText('doctor') });

    expect(image.status).toBe(415);
    expect(tooShort.status).toBe(400);
    expect(asDoctor.status).toBe(403);
  });
});
