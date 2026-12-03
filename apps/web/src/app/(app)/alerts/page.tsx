import { PageHeader } from '@/components/ui';
import { AlertsBoard, type AlertFilters } from './alerts-board';

export const metadata = { title: 'Alerts · CareSignal' };

type SearchParams = Promise<{ view?: string; tier?: string; focus?: string }>;

const VIEWS: AlertFilters['view'][] = ['active', 'snoozed', 'resolved', 'all'];

export default async function AlertsPage({ searchParams }: { searchParams: SearchParams }) {
  const { view, tier, focus } = await searchParams;

  // The email link opens /alerts?focus=<id>. Use "all" so the alert is found even if it moved on.
  const initial: AlertFilters = {
    view: VIEWS.find((v) => v === view) ?? (focus ? 'all' : 'active'),
    tier: tier === 'HIGH' || tier === 'MEDIUM' ? tier : '',
  };

  return (
    <>
      <PageHeader title="Alerts" description="HIGH first, then newest. Updates live." />
      <AlertsBoard initial={initial} focusId={focus} />
    </>
  );
}
