'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon, SendIcon, SparklesIcon } from '@/components/icons';
import { Avatar, buttonClass } from '@/components/ui';
import { postJson } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';
import type { AssistantAnswer } from '@/lib/types';

const EXAMPLES = [
  { title: 'Missed follow-ups', question: 'Which HIGH risk patients have missed their follow-up?' },
  { title: 'Explain a score', question: 'Why is the top HIGH risk patient high risk?' },
  { title: 'Alert summary', question: 'Summarise the open alerts.' },
  { title: 'Who to call first', question: 'List the highest risk patients.' },
];

interface Exchange {
  question: string;
  answer?: AssistantAnswer;
  error?: string;
}

/**
 * Each question is sent on its own (no chat history to the API). That keeps every
 * answer grounded in fresh tool results, and keeps the request small and easy to audit.
 */
export function AssistantChat() {
  const [question, setQuestion] = useState('');
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Keep the newest message in view.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [exchanges]);

  async function ask(text: string) {
    const q = text.trim();
    if (q.length < 3 || busy) return;
    setBusy(true);
    setQuestion('');
    setExchanges((list) => [...list, { question: q }]);

    let result: Exchange;
    try {
      result = { question: q, answer: await postJson<AssistantAnswer>('/assistant/ask', { question: q }) };
    } catch (err) {
      const message =
        err instanceof ApiError && err.status === 429
          ? 'Too many questions in a minute. Please wait a moment.'
          : err instanceof ApiError
            ? err.message
            : 'The assistant is not available right now.';
      result = { question: q, error: message };
    }
    // Replace the last (pending) exchange with the finished one.
    setExchanges((list) => [...list.slice(0, -1), result]);
    setBusy(false);
  }

  return (
    <section className="flex h-[calc(100vh-14rem)] min-h-[480px] flex-col overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="scroll-thin flex-1 overflow-y-auto px-5 py-6 sm:px-8" aria-live="polite">
        {exchanges.length === 0 ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center pt-6 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-md">
              <SparklesIcon className="h-6 w-6" />
            </span>
            <h2 className="mt-4 text-lg font-semibold text-slate-900">How can I help with your patients today?</h2>
            <p className="mt-1 text-sm text-slate-500">Answers come only from CareSignal data, through read-only tools.</p>
            <div className="mt-6 grid w-full gap-3 sm:grid-cols-2">
              {EXAMPLES.map((example) => (
                <button
                  key={example.title}
                  onClick={() => ask(example.question)}
                  className="group rounded-xl border border-slate-200 p-4 text-left transition hover:border-brand-500/50 hover:bg-brand-50/40"
                >
                  <span className="flex items-center justify-between text-sm font-medium text-slate-900">
                    {example.title}
                    <ArrowRightIcon className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">{example.question}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {exchanges.map((exchange, index) => (
              <div key={index} className="space-y-4">
                <div className="flex justify-end">
                  <p className="max-w-[80%] rounded-2xl rounded-br-md bg-ink-900 px-4 py-2.5 text-sm text-white">{exchange.question}</p>
                </div>
                <div className="flex gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white">
                    <SparklesIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    {exchange.error ? (
                      <p className="w-fit rounded-2xl rounded-tl-md bg-tier-high-bg px-4 py-2.5 text-sm text-tier-high">{exchange.error}</p>
                    ) : exchange.answer ? (
                      <AnswerView answer={exchange.answer} />
                    ) : (
                      <Typing />
                    )}
                  </div>
                </div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-4 sm:px-8">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="mx-auto flex max-w-3xl items-center gap-2 rounded-xl bg-white p-1.5 shadow-sm ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500/40"
        >
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={500}
            placeholder="Ask about patients, risk or alerts…"
            className="flex-1 bg-transparent px-3 py-2 text-sm placeholder:text-slate-400 focus:outline-none"
            aria-label="Question"
          />
          <button className={buttonClass.primary} disabled={busy || question.trim().length < 3} aria-label="Ask">
            <SendIcon /> Ask
          </button>
        </form>
        <p className="mx-auto mt-2 max-w-3xl text-center text-xs text-slate-400">
          AI answers can be wrong. Check the patient page before acting.
        </p>
      </div>
    </section>
  );
}

function Typing() {
  return (
    <div className="flex w-fit gap-1 rounded-2xl rounded-tl-md bg-slate-100 px-4 py-3" aria-label="Looking it up">
      {[0, 150, 300].map((delay) => (
        <span key={delay} className="h-2 w-2 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${delay}ms` }} />
      ))}
    </div>
  );
}

function AnswerView({ answer }: { answer: AssistantAnswer }) {
  return (
    <div className="space-y-3">
      {/* Plain text, not HTML: React escapes it, so model output can never inject markup. */}
      <p className="w-fit max-w-full whitespace-pre-wrap rounded-2xl rounded-tl-md bg-slate-100 px-4 py-2.5 text-sm leading-relaxed text-slate-800">
        {answer.answer}
      </p>

      {answer.patients.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {answer.patients.map((patient) => (
            <Link
              key={patient.id}
              href={`/patients/${patient.id}`}
              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pr-3 pl-1 text-xs font-medium text-slate-700 transition hover:border-brand-500/60 hover:text-brand-700"
            >
              <Avatar name={patient.name} size="sm" />
              {patient.name}
              <span className="font-mono font-normal text-slate-400">{patient.mrn}</span>
            </Link>
          ))}
        </div>
      )}

      <details className="text-xs text-slate-500">
        <summary className="cursor-pointer select-none hover:text-slate-700">
          {answer.toolCalls.length} tool call{answer.toolCalls.length === 1 ? '' : 's'} · {answer.model}
          {answer.stoppedReason === 'step_limit' && ' · stopped at the step limit'}
        </summary>
        <ul className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3 font-mono ring-1 ring-slate-200/80">
          {answer.toolCalls.map((call, i) => (
            <li key={i} className={call.ok ? 'text-slate-600' : 'text-tier-high'}>
              {call.ok ? '✓' : '✗'} {call.name}({JSON.stringify(call.arguments)})
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
