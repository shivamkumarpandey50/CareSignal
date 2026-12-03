import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AuditAction } from '../src/generated/prisma/enums';
import { PrismaService } from '../src/prisma/prisma.service';

// Runs the real app against the seeded database (`pnpm infra:up && pnpm db:seed` first).
// It only reads data and adds audit rows; it does not create patients.

describe('Auth, roles, patients and audit (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let doctorToken: string;
  let doctorId: string;
  let coordinatorToken: string;

  const password = () => process.env.SEED_USER_PASSWORD ?? 'Demo@12345';
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(email: string) {
    const res = await request(app.getHttpServer()).post('/auth/login').send({ email, password: password() });
    expect(res.status).toBe(200);
    return res.body as { accessToken: string; user: { id: string } };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const doctor = await login('doctor@caresignal.test');
    doctorToken = doctor.accessToken;
    doctorId = doctor.user.id;
    coordinatorToken = (await login('coordinator@caresignal.test')).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('authentication', () => {
    it('returns 401 in the standard error shape when no token is sent', async () => {
      const res = await request(app.getHttpServer()).get('/patients');

      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ statusCode: 401, error: 'Unauthorized', path: '/patients' });
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    });

    it('gives the same answer for a wrong password and an unknown email', async () => {
      const wrongPassword = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'doctor@caresignal.test', password: 'wrong-password' });
      const unknownEmail = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'nobody@caresignal.test', password: 'wrong-password' });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
    });

    it('GET /auth/me returns the user without the password hash', async () => {
      const res = await request(app.getHttpServer()).get('/auth/me').set(auth(doctorToken));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ email: 'doctor@caresignal.test', role: 'DOCTOR' });
      expect(res.body).not.toHaveProperty('passwordHash');
    });
  });

  describe('patients + audit', () => {
    const countDoctorReads = () =>
      prisma.auditLog.count({ where: { userId: doctorId, action: AuditAction.READ, entity: 'Patient' } });

    it('lists patients with pagination and writes one READ audit row per patient shown', async () => {
      const before = await countDoctorReads();

      const res = await request(app.getHttpServer()).get('/patients?page=1&pageSize=5').set(auth(doctorToken));

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(5);
      expect(res.body.meta).toMatchObject({ page: 1, pageSize: 5 });
      expect(res.body.data[0]).not.toHaveProperty('phone'); // minimum necessary in lists
      expect(await countDoctorReads()).toBe(before + 5);
    });

    it('returns a patient summary and audits it against that patient id', async () => {
      const { id } = await prisma.patient.findFirstOrThrow({ select: { id: true } });

      const res = await request(app.getHttpServer()).get(`/patients/${id}`).set(auth(doctorToken));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id, openAlertCount: expect.any(Number) });
      expect(Array.isArray(res.body.latestVitals)).toBe(true);
      const audit = await prisma.auditLog.findFirst({
        where: { userId: doctorId, entityId: id },
        orderBy: { createdAt: 'desc' },
      });
      expect(audit?.metadata).toEqual({ view: 'patient-summary' });
    });

    it('returns the timeline without the raw note text', async () => {
      const { patientId } = await prisma.clinicalNote.findFirstOrThrow({ select: { patientId: true } });

      const res = await request(app.getHttpServer()).get(`/patients/${patientId}/timeline`).set(auth(doctorToken));

      expect(res.status).toBe(200);
      expect(res.body.notes.length).toBeGreaterThan(0);
      expect(res.body.notes[0]).not.toHaveProperty('rawText');
    });

    it('returns 400 for a malformed id and 404 for an unknown one', async () => {
      const bad = await request(app.getHttpServer()).get('/patients/not-a-uuid').set(auth(doctorToken));
      const missing = await request(app.getHttpServer())
        .get('/patients/00000000-0000-4000-8000-000000000000')
        .set(auth(doctorToken));

      expect(bad.status).toBe(400);
      expect(missing.status).toBe(404);
    });
  });

  describe('roles and validation', () => {
    it('forbids a DOCTOR from creating a patient (403)', async () => {
      const res = await request(app.getHttpServer())
        .post('/patients')
        .set(auth(doctorToken))
        .send({ mrn: 'MRN-999999', name: 'Test Person', age: 40, sex: 'FEMALE' });

      expect(res.status).toBe(403);
    });

    it('validates a COORDINATOR request and lists every problem (400)', async () => {
      const res = await request(app.getHttpServer())
        .post('/patients')
        .set(auth(coordinatorToken))
        .send({ mrn: 'bad', age: 'forty', sex: 'UNKNOWN', isAdmin: true });

      expect(res.status).toBe(400);
      expect(Array.isArray(res.body.message)).toBe(true);
      expect(res.body.message).toEqual(
        expect.arrayContaining([expect.stringContaining('mrn'), expect.stringContaining('isAdmin')]),
      );
    });

    it('allows only ADMIN to list users', async () => {
      const res = await request(app.getHttpServer()).get('/users').set(auth(doctorToken));
      expect(res.status).toBe(403);
    });
  });

  // Last on purpose: after this the login route is blocked for this IP for a minute.
  it('rate-limits login attempts (429)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'doctor@caresignal.test', password: 'wrong-password' });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});
