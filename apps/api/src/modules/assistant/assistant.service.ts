import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../../common/types/auth-user';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { type ChatMessage, LLM_PROVIDER, type LlmProvider, type ToolCall } from '../llm/llm-provider';
import { MaskingService } from '../masking/masking.service';
import { ASSISTANT_SYSTEM_PROMPT } from './assistant.prompts';
import { TOOL_DEFINITIONS, ToolError, TOOLS_BY_NAME } from './assistant.tools';
import { PatientRefs } from './patient-refs';

/** One question may take a few rounds (list patients -> look at one), but never loop forever. */
export const MAX_STEPS = 5;
/** Tool calls the model may ask for in one round. */
export const MAX_CALLS_PER_STEP = 5;
/** Big tool results cost money and push the question out of the model's attention. */
const MAX_TOOL_RESULT_CHARS = 8_000;

export interface ToolCallLog {
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
}

export interface AssistantAnswer {
  answer: string;
  /** Patients named in the answer, so the web app can link to them. */
  patients: Array<{ ref: string; id: string; name: string; mrn: string }>;
  toolCalls: ToolCallLog[];
  model: string;
  stoppedReason: 'answered' | 'step_limit';
}

type ToolOutput = { error: string } | { result: unknown };

/**
 * The tool-calling loop:
 *   1. send the question + tool list to the model
 *   2. the model asks for tools -> we check and run them -> send the results back
 *   3. repeat until the model writes an answer (or we hit MAX_STEPS)
 * The model never touches the database. It can only ask; our code decides and runs.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly masking: MaskingService,
    @Inject(LLM_PROVIDER) private readonly llm: LlmProvider,
  ) {}

  async ask(question: string, user: AuthUser): Promise<AssistantAnswer> {
    const refs = new PatientRefs();
    const toolCalls: ToolCallLog[] = [];

    // Generic identifiers typed by the user (an MRN, phone, email) are masked before leaving our system.
    const messages: ChatMessage[] = [{ role: 'user', content: this.masking.mask(question, { name: '', mrn: '' }).text }];

    for (let step = 0; step < MAX_STEPS; step++) {
      const reply = await this.callModel(messages);

      if (reply.toolCalls.length === 0) {
        return this.finish(reply.text ?? '', refs, toolCalls, user, 'answered');
      }

      messages.push({ role: 'assistant', content: reply.text, toolCalls: reply.toolCalls, providerData: reply.providerData });
      // Every call gets a result (the API requires it), but only the first few are run.
      for (const [index, call] of reply.toolCalls.entries()) {
        const output =
          index < MAX_CALLS_PER_STEP
            ? await this.runTool(call, refs)
            : { error: `Too many tool calls in one step (max ${MAX_CALLS_PER_STEP}).` };
        toolCalls.push({ name: call.name, arguments: call.arguments, ok: 'result' in output });
        messages.push({ role: 'tool', toolCallId: call.id, name: call.name, content: limitSize(JSON.stringify(output)) });
      }
    }

    const fallback = 'I could not finish answering this question. Please ask something more specific.';
    return this.finish(fallback, refs, toolCalls, user, 'step_limit');
  }

  /**
   * Runs `work` in a READ ONLY transaction: Postgres itself refuses any INSERT, UPDATE or DELETE.
   * So even a bug in a tool (or a tool someone adds later) cannot change data.
   */
  runReadOnly<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return work(tx);
    });
  }

  private async callModel(messages: ChatMessage[]) {
    try {
      return await this.llm.chat({ system: ASSISTANT_SYSTEM_PROMPT, messages, tools: TOOL_DEFINITIONS });
    } catch (error) {
      this.logger.error(`Assistant model call failed: ${String(error)}`);
      throw new ServiceUnavailableException('The assistant is not available right now. Please try again.');
    }
  }

  /** Never throws for a bad request from the model: the error goes back to it as the tool result. */
  private async runTool(call: ToolCall, refs: PatientRefs): Promise<ToolOutput> {
    const tool = TOOLS_BY_NAME.get(call.name);
    if (!tool) {
      return { error: `Unknown tool "${call.name}". Available tools: ${[...TOOLS_BY_NAME.keys()].join(', ')}.` };
    }

    const args = tool.schema.safeParse(call.arguments);
    if (!args.success) {
      return { error: `Invalid arguments for ${call.name}: ${z.prettifyError(args.error)}` };
    }

    try {
      const now = new Date();
      // `as never`: each tool has its own argument type; safeParse above already checked them.
      const result = await this.runReadOnly((db) => tool.run(args.data as never, { db, refs, now }));
      return { result };
    } catch (error) {
      if (error instanceof ToolError) return { error: error.message };
      throw error; // a real bug or a database problem: a 500, not something for the model
    }
  }

  private async finish(
    text: string,
    refs: PatientRefs,
    toolCalls: ToolCallLog[],
    user: AuthUser,
    stoppedReason: AssistantAnswer['stoppedReason'],
  ): Promise<AssistantAnswer> {
    const mentioned = refs.mentionedIn(text);

    // The doctor is about to see these patients' names: audit it like any other read.
    await this.audit.logReads(
      user.id,
      'Patient',
      mentioned.map((p) => p.id),
      { view: 'assistant', tools: toolCalls.map((c) => c.name) },
    );

    return {
      answer: refs.reveal(text),
      patients: mentioned.map(({ ref, id, name, mrn }) => ({ ref, id, name, mrn })),
      toolCalls,
      model: this.llm.model,
      stoppedReason,
    };
  }
}

function limitSize(json: string): string {
  return json.length <= MAX_TOOL_RESULT_CHARS
    ? json
    : `${json.slice(0, MAX_TOOL_RESULT_CHARS)}... [cut: result too long, ask for fewer rows]`;
}
