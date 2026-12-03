import type { ReactNode } from 'react';
import { BellIcon, HeartPulseIcon, LogoMark, ShieldIcon } from '@/components/icons';
import { LoginForm } from './login-form';

export const metadata = { title: 'Log in · CareSignal' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const { expired } = await searchParams;

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      {/* Brand panel (large screens only). */}
      <section className="relative hidden overflow-hidden bg-ink-900 p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -top-40 -right-40 h-[28rem] w-[28rem] rounded-full bg-brand-600/30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-24 h-80 w-80 rounded-full bg-sky-500/20 blur-3xl" />

        <div className="relative flex items-center gap-2.5">
          <LogoMark className="h-9 w-9" />
          <span className="text-lg font-semibold">CareSignal</span>
        </div>

        <div className="relative mt-auto max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            The right patient, in front of the right clinician, at the right time.
          </h2>
          <p className="mt-4 text-slate-300">
            Risk scores from vitals and discharge notes, with tiered alerts that don&apos;t flood your team.
          </p>
          <ul className="mt-8 space-y-4 text-sm">
            <Feature icon={<HeartPulseIcon className="h-5 w-5" />} title="Explainable risk" text="Every score shows the factors behind it." />
            <Feature icon={<BellIcon className="h-5 w-5" />} title="Tiered alerts" text="HIGH right away, MEDIUM in a daily digest, LOW on the dashboard." />
            <Feature icon={<ShieldIcon className="h-5 w-5" />} title="Private by design" text="Identifiers are masked before AI, and every read is audited." />
          </ul>
        </div>

        <p className="relative mt-12 text-xs text-slate-500">Demo with synthetic data only. Not for clinical use.</p>
      </section>

      {/* Form */}
      <section className="flex items-center justify-center bg-white px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-2.5 lg:hidden">
            <LogoMark />
            <span className="text-lg font-semibold">CareSignal</span>
          </div>

          <h1 className="mt-8 text-2xl font-semibold tracking-tight lg:mt-0">Welcome back</h1>
          <p className="mt-1 text-sm text-slate-500">Log in to see your patients and alerts.</p>

          {expired && (
            <p role="status" className="mt-5 rounded-lg bg-tier-medium-bg px-3 py-2 text-sm text-tier-medium ring-1 ring-tier-medium/20">
              Your session ended. Please log in again.
            </p>
          )}

          <LoginForm />

          <div className="mt-8 rounded-xl bg-slate-50 p-4 text-xs text-slate-600 ring-1 ring-slate-200/80">
            <p className="font-semibold text-slate-700">Demo accounts (synthetic data)</p>
            <p className="mt-1.5">
              <span className="font-mono">admin@</span> · <span className="font-mono">doctor@</span> ·{' '}
              <span className="font-mono">coordinator@caresignal.test</span>
            </p>
            <p className="mt-1">Password: SEED_USER_PASSWORD from .env (default Demo@12345)</p>
          </div>
        </div>
      </section>
    </main>
  );
}

function Feature({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-brand-500">{icon}</span>
      <span>
        <span className="block font-medium text-white">{title}</span>
        <span className="text-slate-400">{text}</span>
      </span>
    </li>
  );
}
