import { TOOL_DEFINITIONS, TOOLS_BY_NAME } from './assistant.tools';
import { PatientRefs } from './patient-refs';

const asha = { id: 'id-asha', name: 'Asha Verma', mrn: 'MRN-100001' };
const ravi = { id: 'id-ravi', name: 'Ravi Kumar', mrn: 'MRN-100002' };

describe('PatientRefs', () => {
  it('gives each patient one stable ref', () => {
    const refs = new PatientRefs();
    expect(refs.refFor(asha)).toBe('PATIENT_1');
    expect(refs.refFor(ravi)).toBe('PATIENT_2');
    expect(refs.refFor(asha)).toBe('PATIENT_1');
  });

  it('resolves only refs it handed out', () => {
    const refs = new PatientRefs();
    refs.refFor(asha);
    expect(refs.idFor('PATIENT_1')).toBe('id-asha');
    expect(refs.idFor('PATIENT_9')).toBeUndefined(); // the model cannot invent a patient
  });

  it('removes the name, name parts and MRN from free text', () => {
    const refs = new PatientRefs();
    const text = refs.scrub('Red flags: Asha Verma lives alone; Asha missed doses (MRN-100001)', asha);
    expect(text).toBe('Red flags: PATIENT_1 lives alone; PATIENT_1 missed doses (PATIENT_1)');
  });

  it('reveals names only for known refs and lists who was mentioned', () => {
    const refs = new PatientRefs();
    refs.refFor(asha);
    refs.refFor(ravi);
    const answer = 'Check PATIENT_2 first, then PATIENT_1. PATIENT_7 is unknown.';

    expect(refs.reveal(answer)).toBe(
      'Check Ravi Kumar (MRN-100002) first, then Asha Verma (MRN-100001). PATIENT_7 is unknown.',
    );
    expect(refs.mentionedIn(answer).map((p) => p.id)).toEqual(['id-ravi', 'id-asha']);
  });

  it('does not confuse PATIENT_1 with PATIENT_12', () => {
    const refs = new PatientRefs();
    for (let i = 1; i <= 12; i++) refs.refFor({ id: `id-${i}`, name: `Name ${i}`, mrn: `MRN-${i}` });
    expect(refs.mentionedIn('PATIENT_12').map((p) => p.id)).toEqual(['id-12']);
  });
});

describe('assistant tools', () => {
  it('has only read tools, each described with a JSON Schema', () => {
    expect([...TOOLS_BY_NAME.keys()]).toEqual([
      'list_patients',
      'find_overdue_high_risk_patients',
      'get_patient_risk',
      'list_open_alerts',
      'get_alert_summary',
    ]);
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.parameters).toMatchObject({ type: 'object', additionalProperties: false });
      expect(tool.parameters).not.toHaveProperty('$schema');
    }
  });

  it('rejects arguments the model makes up', () => {
    const listPatients = TOOLS_BY_NAME.get('list_patients')!;
    expect(listPatients.schema.safeParse({ tier: 'HIGH', limit: 5 }).success).toBe(true);
    expect(listPatients.schema.safeParse({ tier: 'CRITICAL' }).success).toBe(false);
    expect(listPatients.schema.safeParse({ limit: 500 }).success).toBe(false);
    expect(listPatients.schema.safeParse({ sql: 'DROP TABLE patients' }).success).toBe(false); // strict
  });
});
