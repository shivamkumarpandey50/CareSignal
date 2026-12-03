'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ComponentType, SVGProps } from 'react';
import type { Role, User } from '@/lib/types';
import { BellIcon, DatabaseIcon, FileTextIcon, HomeIcon, LogOutIcon, LogoMark, SparklesIcon, UsersIcon } from './icons';
import { initials } from './ui';

const LINKS: Array<{ href: string; label: string; icon: ComponentType<SVGProps<SVGSVGElement>>; roles?: Role[] }> = [
  { href: '/', label: 'Overview', icon: HomeIcon },
  { href: '/alerts', label: 'Alerts', icon: BellIcon },
  { href: '/patients', label: 'Patients', icon: UsersIcon },
  { href: '/notes', label: 'Clinical notes', icon: FileTextIcon },
  { href: '/import', label: 'FHIR import', icon: DatabaseIcon, roles: ['ADMIN', 'COORDINATOR'] },
  // Hidden for coordinators. Hiding is only for a clean UI; the API refuses them anyway (403).
  { href: '/assistant', label: 'AI assistant', icon: SparklesIcon, roles: ['ADMIN', 'DOCTOR'] },
];

export function Nav({ user }: { user: User }) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  const links = LINKS.filter((link) => !link.roles || link.roles.includes(user.role));

  return (
    <aside className="sticky top-0 z-20 flex w-full flex-col bg-ink-900 text-slate-300 md:h-screen md:w-64 md:shrink-0">
      <div className="flex items-center justify-between gap-3 px-5 py-4 md:py-6">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark />
          <span>
            <span className="block text-base font-semibold leading-tight text-white">CareSignal</span>
            <span className="hidden text-[11px] text-slate-400 md:block">Patient risk &amp; alerts</span>
          </span>
        </Link>
        {/* Small screens: the user block below is hidden, so log out sits in the top bar. */}
        <button onClick={logout} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white md:hidden" aria-label="Log out">
          <LogOutIcon className="h-5 w-5" />
        </button>
      </div>

      <p className="hidden px-5 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 md:block">Workspace</p>
      <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0" aria-label="Main">
        {links.map(({ href, label, icon: LinkIcon }) => {
          const active = isActive(href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`group relative flex items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition ${
                active ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
              }`}
            >
              {active && <span className="absolute top-2 bottom-2 left-0 hidden w-0.5 rounded-full bg-brand-500 md:block" />}
              <LinkIcon className={`h-[18px] w-[18px] ${active ? 'text-brand-500' : 'text-slate-500 group-hover:text-slate-300'}`} />
              {label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto hidden p-3 md:block">
        <div className="rounded-xl bg-ink-800 p-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
              {initials(user.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-white">{user.name}</p>
              <p className="text-xs capitalize text-slate-400">{user.role.toLowerCase()}</p>
            </div>
            <button
              onClick={logout}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"
              aria-label="Log out"
              title="Log out"
            >
              <LogOutIcon />
            </button>
          </div>
        </div>
        <p className="mt-3 px-1 text-[11px] leading-relaxed text-slate-500">Synthetic demo data only. Not for clinical use.</p>
      </div>
    </aside>
  );
}
