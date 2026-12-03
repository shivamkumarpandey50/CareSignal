'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { RefreshIcon } from '@/components/icons';
import { buttonClass } from '@/components/ui';
import { postJson } from '@/lib/client-api';
import { ApiError } from '@/lib/errors';

/**
 * The API answers 202 ("queued"), not the new score: the worker scores in the background.
 * So we wait a moment, then reload the server data. Good enough for a demo; a real app
 * could listen on the SSE stream instead.
 */
export function RecalculateButton({ patientId }: { patientId: string }) {
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function recalculate() {
    setState('busy');
    try {
      await postJson(`/patients/${patientId}/risk/recalculate`);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      router.refresh();
      setState('idle');
      setMessage('Score updated.');
    } catch (error) {
      setState('error');
      setMessage(error instanceof ApiError ? error.message : 'Could not queue the recalculation.');
    }
  }

  return (
    <div className="flex items-center gap-3">
      {message && <span className={`text-sm ${state === 'error' ? 'text-tier-high' : 'text-slate-500'}`}>{message}</span>}
      <button onClick={recalculate} disabled={state === 'busy'} className={buttonClass.secondary}>
        <RefreshIcon className={`h-4 w-4 ${state === 'busy' ? 'animate-spin' : ''}`} />
        {state === 'busy' ? 'Recalculating…' : 'Recalculate risk'}
      </button>
    </div>
  );
}
