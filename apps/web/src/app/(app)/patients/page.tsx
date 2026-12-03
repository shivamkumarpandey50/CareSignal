import Link from 'next/link';
import { TierBadge } from '@/components/badges';
import { SearchIcon } from '@/components/icons';
import { Avatar, Card, EmptyState, PageHeader, Pagination, buttonClass, inputClass } from '@/components/ui';
import { conditionLabel, timeAgo } from '@/lib/format';
import { serverGet } from '@/lib/server-api';
import type { Paginated, PatientListItem } from '@/lib/types';

export const metadata = { title: 'Patients · CareSignal' };

const TIERS = ['HIGH', 'MEDIUM', 'LOW'] as const;
const MAX_CONDITION_CHIPS = 2;

type SearchParams = Promise<{ search?: string; tier?: string; page?: string }>;

export default async function PatientsPage({ searchParams }: { searchParams: SearchParams }) {
  const { search = '', tier = '', page = '1' } = await searchParams;

  // Only pass on values we know; anything else in the URL is ignored.
  const activeTier = (TIERS as readonly string[]).includes(tier) ? tier : '';
  const params = new URLSearchParams({ page: String(Math.max(1, Number(page) || 1)), pageSize: '20' });
  if (search.trim()) params.set('search', search.trim());
  if (activeTier) params.set('tier', activeTier);

  const result = await serverGet<Paginated<PatientListItem>>(`/patients?${params}`);

  /** Link to this page with some parameters changed; page goes back to 1 unless given. */
  const hrefWith = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    next.delete('pageSize');
    next.set('page', '1');
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return `/patients?${next}`;
  };

  return (
    <>
      <PageHeader title="Patients" description="Everyone being monitored, highest risk first." />

      <Card bodyClassName="p-0">
        {/* Filters. A plain GET form: the filters live in the URL, so a filtered list can be bookmarked or shared. */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
          <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Risk tier">
            {[{ value: '', label: 'All' }, ...TIERS.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() }))].map(
              (option) => (
                <Link
                  key={option.label}
                  href={hrefWith({ tier: option.value })}
                  aria-current={activeTier === option.value ? 'true' : undefined}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    activeTier === option.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {option.label}
                </Link>
              ),
            )}
          </div>

          <form className="flex gap-2" action="/patients">
            {activeTier && <input type="hidden" name="tier" value={activeTier} />}
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                name="search"
                defaultValue={search}
                placeholder="Search name or MRN"
                className={`${inputClass} w-64 pl-9`}
                aria-label="Search"
              />
            </div>
            <button className={buttonClass.secondary}>Search</button>
            {search && (
              <Link href={hrefWith({ search: '' })} className={buttonClass.ghost}>
                Clear
              </Link>
            )}
          </form>
        </div>

        {result.data.length === 0 ? (
          <div className="p-6">
            <EmptyState>No patients match these filters.</EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="whitespace-nowrap bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Patient</th>
                  <th className="px-5 py-3 font-medium">Age / sex</th>
                  <th className="px-5 py-3 font-medium">Conditions</th>
                  <th className="px-5 py-3 font-medium">Risk</th>
                  <th className="px-5 py-3 text-right font-medium">Last scored</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.data.map((p) => (
                  <tr key={p.id} className="group transition hover:bg-slate-50/80">
                    <td className="px-5 py-3">
                      <Link href={`/patients/${p.id}`} className="flex items-center gap-3">
                        <Avatar name={p.name} />
                        <span>
                          <span className="block whitespace-nowrap font-medium text-slate-900 group-hover:text-brand-700">{p.name}</span>
                          <span className="font-mono text-xs text-slate-500">{p.mrn}</span>
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                      {p.age} y · {p.sex.charAt(0) + p.sex.slice(1).toLowerCase()}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-1">
                        {p.conditions.slice(0, MAX_CONDITION_CHIPS).map((c) => (
                          <span key={c} className="whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                            {conditionLabel(c)}
                          </span>
                        ))}
                        {p.conditions.length > MAX_CONDITION_CHIPS && (
                          <span
                            className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-500"
                            title={p.conditions.slice(MAX_CONDITION_CHIPS).map(conditionLabel).join(', ')}
                          >
                            +{p.conditions.length - MAX_CONDITION_CHIPS}
                          </span>
                        )}
                        {p.conditions.length === 0 && <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <TierBadge tier={p.currentRiskTier} score={p.currentRiskScore} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right text-xs text-slate-500">
                      {p.riskUpdatedAt ? timeAgo(p.riskUpdatedAt) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
          <span>
            {result.meta.total} patient{result.meta.total === 1 ? '' : 's'}
          </span>
          <Pagination
            page={result.meta.page}
            totalPages={result.meta.totalPages}
            hrefFor={(target) => hrefWith({ page: String(target) })}
          />
        </div>
      </Card>
    </>
  );
}
