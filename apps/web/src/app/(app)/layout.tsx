import type { ReactNode } from 'react';
import { Nav } from '@/components/nav';
import { getCurrentUser } from '@/lib/server-api';

// Every page in this group shows live patient data: never cache it.
export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();

  return (
    <div className="md:flex">
      <Nav user={user} />
      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-9">{children}</div>
      </main>
    </div>
  );
}
