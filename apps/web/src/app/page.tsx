// Temporary M1 home page: proves the web app runs and can reach the api.
// Replaced by the real dashboard in M7.

export const dynamic = 'force-dynamic';

interface Health {
  status: string;
  db: string;
  time: string;
}

async function getHealth(): Promise<Health | null> {
  // On the server inside Docker the api is at http://api:4000, not localhost.
  const baseUrl = process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  try {
    const res = await fetch(`${baseUrl}/health`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as Health) : null;
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const health = await getHealth();

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6">
      <p className="text-sm font-medium text-brand-600">CareSignal</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">Patient risk &amp; tiered alerts</h1>
      <p className="mt-3 text-slate-600">
        Milestone 1 scaffold. The dashboard arrives in milestone 7.
      </p>

      <div className="mt-8 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-sm font-medium text-slate-500">API status</h2>
        {health ? (
          <p className="mt-2 flex items-center gap-2 text-tier-low">
            <span className="h-2.5 w-2.5 rounded-full bg-tier-low" aria-hidden />
            API {health.status}, database {health.db}
          </p>
        ) : (
          <p className="mt-2 flex items-center gap-2 text-tier-high">
            <span className="h-2.5 w-2.5 rounded-full bg-tier-high" aria-hidden />
            API not reachable
          </p>
        )}
      </div>
    </main>
  );
}
