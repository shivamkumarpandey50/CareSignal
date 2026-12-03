import { redirect } from 'next/navigation';
import { ShieldIcon } from '@/components/icons';
import { Card, PageHeader } from '@/components/ui';
import { getCurrentUser } from '@/lib/server-api';
import { ImportForm } from './import-form';

export const metadata = { title: 'FHIR import · CareSignal' };

// What the importer reads, in plain words. The API (fhir-codes.ts) is the source of truth.
const MAPPING: Array<[resource: string, becomes: string]> = [
  ['Patient', 'Patient, matched by the MR identifier (MRN). Name, age from birthDate, sex, phone.'],
  ['Condition', 'Chronic condition, from SNOMED CT or ICD-10 codes. Active conditions only.'],
  ['Encounter', 'Admission: inpatient, emergency or outpatient, with its dates.'],
  ['Observation', 'Vital sign, by LOINC code. °F and mmol/L are converted; impossible values are refused.'],
];

export default async function ImportPage() {
  const user = await getCurrentUser();
  // Same rule as the API (ADMIN, COORDINATOR); the API refuses everyone else with 403 anyway.
  if (user.role !== 'ADMIN' && user.role !== 'COORDINATOR') redirect('/');

  return (
    <>
      <PageHeader
        title="FHIR import"
        description="Load patients and their history from another system as a FHIR R4 Bundle. The risk score of every changed patient is recalculated."
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Card title="Import a bundle" description="Paste FHIR JSON or upload a .json file (at most 5 MB, 1000 entries)">
          <ImportForm />
        </Card>

        <div className="space-y-4">
          <Card title="What is imported">
            <dl className="space-y-3 text-sm">
              {MAPPING.map(([resource, becomes]) => (
                <div key={resource}>
                  <dt className="font-mono text-xs font-semibold text-brand-700">{resource}</dt>
                  <dd className="text-slate-600">{becomes}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-500">
              Anything else is skipped and listed in the report with the reason. Importing the same bundle
              again changes nothing: each encounter and vital remembers its FHIR id.
            </p>
          </Card>
          <div className="flex gap-3 rounded-xl bg-brand-50 p-4 text-sm text-brand-800 ring-1 ring-brand-600/10">
            <ShieldIcon className="h-5 w-5 shrink-0" />
            <p>All of it is saved in one transaction, or nothing is. Use synthetic data only.</p>
          </div>
        </div>
      </div>
    </>
  );
}
