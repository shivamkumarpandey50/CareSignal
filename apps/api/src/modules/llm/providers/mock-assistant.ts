import type { ChatMessage, ChatRequest, ChatResult } from '../llm-provider';

/** Put one of these in a question to test the assistant's guardrails without a real model. */
export const MOCK_UNKNOWN_TOOL = '[[MOCK_UNKNOWN_TOOL]]';
export const MOCK_BAD_ARGUMENTS = '[[MOCK_BAD_ARGUMENTS]]';
export const MOCK_TOOL_LOOP = '[[MOCK_TOOL_LOOP]]';

/**
 * A fake "model" for the assistant: it chooses a tool by keywords and writes the answer from
 * the tool result. It behaves like a real tool-calling model (call tools first, then answer),
 * so the assistant loop, guardrails and tests run offline with no API key.
 */
export function mockAssistantStep({ messages }: ChatRequest): ChatResult {
  const question = messages.find((m) => m.role === 'user')?.content ?? '';
  const q = question.toLowerCase();
  const results = messages.filter((m): m is Extract<ChatMessage, { role: 'tool' }> => m.role === 'tool');

  const call = (name: string, args: Record<string, unknown>): ChatResult => ({
    text: null,
    toolCalls: [{ id: `mock-call-${results.length + 1}`, name, arguments: args }],
  });

  if (question.includes(MOCK_TOOL_LOOP)) return call('get_alert_summary', {}); // never stops asking
  if (results.length === 0) {
    if (question.includes(MOCK_UNKNOWN_TOOL)) return call('delete_patient', { patientRef: 'PATIENT_1' });
    if (question.includes(MOCK_BAD_ARGUMENTS)) return call('list_patients', { tier: 'CRITICAL', limit: 500 });
    return call(...firstTool(q));
  }

  // "Why ...?" questions: look at the first patient found in more detail (a second tool step).
  const last = results[results.length - 1];
  const ref = /PATIENT_\d+/.exec(last.content)?.[0];
  if (/\bwhy\b|explain|reason/.test(q) && results.length === 1 && ref) {
    return call('get_patient_risk', { patientRef: ref });
  }

  return { text: answerFrom(last.content), toolCalls: [] };
}

function firstTool(q: string): [string, Record<string, unknown>] {
  if (/overdue|missed|follow/.test(q)) return ['find_overdue_high_risk_patients', { limit: 5 }];
  if (/alert/.test(q)) {
    return /\b(list|show|which)\b/.test(q) ? ['list_open_alerts', { limit: 5 }] : ['get_alert_summary', {}];
  }
  const tier = /\bmedium\b/.test(q) ? 'MEDIUM' : /\blow\b/.test(q) ? 'LOW' : 'HIGH';
  return ['list_patients', { tier, limit: 5 }];
}

interface PatientRow {
  ref: string;
  riskTier?: string;
  riskScore?: number | null;
  daysOverdue?: number;
}

/** Turns the last tool result into a short sentence, as a model would. */
function answerFrom(content: string): string {
  // Tool results come as { result: ... } or { error: "..." }.
  let output: { result?: Record<string, unknown>; error?: string };
  try {
    output = JSON.parse(content) as typeof output;
  } catch {
    return content;
  }

  if (typeof output.error === 'string') return `Sorry, I could not get that data: ${output.error}`;
  const data = output.result ?? {};

  if (Array.isArray(data.patients)) {
    const rows = data.patients as PatientRow[];
    if (rows.length === 0) return 'No patients match that question.';
    const lines = rows.map((p) => {
      const overdue = p.daysOverdue === undefined ? '' : `, follow-up ${p.daysOverdue} day(s) overdue`;
      return `${p.ref} (${p.riskTier ?? 'HIGH'}, score ${p.riskScore ?? 'n/a'}${overdue})`;
    });
    return `Found ${rows.length} patient(s): ${lines.join('; ')}.`;
  }

  if (Array.isArray(data.alerts)) {
    const rows = data.alerts as Array<{ ref: string; tier: string; status: string }>;
    if (rows.length === 0) return 'There are no active alerts.';
    return `Active alerts: ${rows.map((a) => `${a.ref} (${a.tier}, ${a.status})`).join('; ')}.`;
  }

  if (Array.isArray(data.factors)) {
    const factors = (data.factors as Array<{ detail: string }>).map((f) => f.detail);
    return `${String(data.ref)} is ${String(data.riskTier)} (score ${String(data.riskScore)}). Main reasons: ${factors.join('; ') || 'none'}.`;
  }

  if (data.activeAlertsByTier && typeof data.activeAlertsByTier === 'object') {
    const byTier = data.activeAlertsByTier as Record<string, number>;
    return `Active alerts: ${byTier.HIGH ?? 0} HIGH and ${byTier.MEDIUM ?? 0} MEDIUM. Notes waiting for review: ${String(data.notesNeedingReview ?? 0)}.`;
  }

  return content;
}
