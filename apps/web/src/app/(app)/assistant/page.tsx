import { ShieldIcon } from '@/components/icons';
import { EmptyState, PageHeader } from '@/components/ui';
import { getCurrentUser } from '@/lib/server-api';
import { AssistantChat } from './assistant-chat';

export const metadata = { title: 'Assistant · CareSignal' };

export default async function AssistantPage() {
  const user = await getCurrentUser();

  if (user.role !== 'ADMIN' && user.role !== 'DOCTOR') {
    return (
      <>
        <PageHeader title="AI assistant" />
        <EmptyState icon={<ShieldIcon className="h-5 w-5" />}>The assistant is available to doctors and admins only.</EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="AI assistant"
        description="Ask about patients, risk and alerts in plain English. It can only read data, never change it."
      />
      <AssistantChat />
    </>
  );
}
