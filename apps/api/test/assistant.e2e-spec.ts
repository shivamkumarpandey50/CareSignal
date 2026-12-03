import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { Prisma, RiskTier } from '../src/generated/prisma/client';
import { AssistantService } from '../src/modules/assistant/assistant.service';
import { LLM_PROVIDER, type LlmProvider } from '../src/modules/llm/llm-provider';
import {
  MOCK_BAD_ARGUMENTS,
  MOCK_TOOL_LOOP,
  MOCK_UNKNOWN_TOOL,
} from '../src/modules/llm/providers/mock-assistant';
import { PrismaService } from '../src/prisma/prisma.service';

// The assistant with the mock model (LLM_PROVIDER=mock), real database and real tools.
// One patient is made the top HIGH-risk patient with an overdue follow-up; restored in afterAll.

describe('Assistant (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let llm: LlmProvider;
  let doctorToken: string;
  let coordinatorToken: string;
  let patient: { id: string; name: string; mrn: string };
  let before: { currentRiskTier: RiskTier | null; currentRiskScore: number | null; riskUpdatedAt: Date | null };
  const created: { followUpId?: string; assessmentId?: string } = {};

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const ask = (question: string, token = doctorToken) =>
    request(app.getHttpServer()).post('/assistant/ask').set(auth(token)).send({ question });

  async function login(email: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: process.env.SEED_USER_PASSWORD ?? 'Demo@12345' });
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    llm = app.get(LLM_PROVIDER);
    doctorToken = await login('doctor@caresignal.test');
    coordinatorToken = await login('coordinator@caresignal.test');

    // A patient no other suite uses (no notes, MRN in the middle of the list).
    const candidates = await prisma.patient.findMany({
      where: { notes: { none: {} } },
      orderBy: { mrn: 'asc' },
      skip: 10,
      take: 1,
      select: { id: true, name: true, mrn: true, currentRiskTier: true, currentRiskScore: true, riskUpdatedAt: true },
    });
    const { id, name, mrn, ...risk } = candidates[0];
    patient = { id, name, mrn };
    before = risk;

    // Make it the highest HIGH-risk patient, with an overdue follow-up and a risk factor
    // whose text contains the patient's name (to check that it is scrubbed).
    await prisma.patient.update({
      where: { id },
      data: { currentRiskTier: 'HIGH', currentRiskScore: 99, riskUpdatedAt: new Date() },
    });
    created.followUpId = (
      await prisma.followUp.create({
        data: { patientId: id, dueDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000), reason: 'e2e' },
      })
    ).id;
    created.assessmentId = (
      await prisma.riskAssessment.create({
        data: {
          patientId: id,
          tier: 'HIGH',
          score: 99,
          engineVersion: 'e2e',
          factors: [
            { code: 'LOW_SPO2', weight: 3, detail: 'SpO2 88% (below 92%)' },
            { code: 'RED_FLAGS', weight: 1, detail: `Red flags: ${name} lives alone` },
          ] as Prisma.InputJsonValue,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (created.assessmentId) await prisma.riskAssessment.delete({ where: { id: created.assessmentId } });
    if (created.followUpId) await prisma.followUp.delete({ where: { id: created.followUpId } });
    await prisma.patient.update({ where: { id: patient.id }, data: before });
    await app.close();
  });

  it('answers with tools, shows real names to the doctor, and never sends them to the model', async () => {
    const chat = jest.spyOn(llm, 'chat');

    const res = await ask('Which high risk patients have missed their follow-up?');

    expect(res.status).toBe(200);
    expect(res.body.toolCalls).toEqual([
      { name: 'find_overdue_high_risk_patients', arguments: { limit: 5 }, ok: true },
    ]);
    expect(res.body.stoppedReason).toBe('answered');
    // Our patient has score 99, so it is first, and its real name is in the answer.
    expect(res.body.answer).toContain(`${patient.name} (${patient.mrn})`);
    expect(res.body.answer).toContain('3 day(s) overdue');
    expect(res.body.patients[0]).toEqual({ ref: 'PATIENT_1', ...patient });

    // Everything the model received: question, tool calls, tool results.
    const sentToModel = JSON.stringify(chat.mock.calls.at(-1)![0]);
    expect(sentToModel).toContain('PATIENT_1');
    expect(sentToModel).not.toContain(patient.name);
    expect(sentToModel).not.toContain(patient.mrn);
    expect(sentToModel).not.toContain(patient.id);
    chat.mockRestore();

    // The doctor saw this patient through the assistant: audited.
    const audit = await prisma.auditLog.findFirst({
      where: { entity: 'Patient', entityId: patient.id, metadata: { path: ['view'], equals: 'assistant' } },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
  });

  it('can take several steps: find the top patient, then explain the score', async () => {
    const chat = jest.spyOn(llm, 'chat');

    const res = await ask('Why is the top high risk patient high risk?');

    expect(res.status).toBe(200);
    expect(res.body.toolCalls.map((c: { name: string }) => c.name)).toEqual(['list_patients', 'get_patient_risk']);
    expect(res.body.answer).toContain('SpO2 88% (below 92%)');
    // The name inside the risk factor text was replaced by the ref before the model saw it...
    expect(JSON.stringify(chat.mock.calls.at(-1)![0])).not.toContain(patient.name);
    // ...and turned back into the name for the doctor.
    expect(res.body.answer).toContain(`Red flags: ${patient.name} (${patient.mrn}) lives alone`);
    chat.mockRestore();
  });

  it('refuses unknown tools and bad arguments, and stops a model that never answers', async () => {
    const unknown = await ask(`Delete this patient ${MOCK_UNKNOWN_TOOL}`);
    expect(unknown.body.toolCalls).toEqual([
      { name: 'delete_patient', arguments: { patientRef: 'PATIENT_1' }, ok: false },
    ]);
    expect(unknown.body.answer).toContain('Unknown tool "delete_patient"');

    const badArgs = await ask(`List patients ${MOCK_BAD_ARGUMENTS}`);
    expect(badArgs.body.toolCalls[0].ok).toBe(false);
    expect(badArgs.body.answer).toContain('Invalid arguments for list_patients');

    const loop = await ask(`Keep going ${MOCK_TOOL_LOOP}`);
    expect(loop.status).toBe(200);
    expect(loop.body.stoppedReason).toBe('step_limit');
    expect(loop.body.toolCalls).toHaveLength(5);
  });

  it('runs tools in a READ ONLY transaction: Postgres refuses writes', async () => {
    const assistant = app.get(AssistantService);
    await expect(
      assistant.runReadOnly((db) => db.patient.updateMany({ where: { id: patient.id }, data: { age: 1 } })),
    ).rejects.toThrow(/read-only transaction/);
    // Nothing changed.
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } })).age).not.toBe(1);
  });

  it('is only for ADMIN and DOCTOR, and validates the question', async () => {
    expect((await ask('Which patients are high risk?', coordinatorToken)).status).toBe(403);
    expect((await ask('hi')).status).toBe(400);
    expect((await ask('x'.repeat(501))).status).toBe(400);
  });
});
