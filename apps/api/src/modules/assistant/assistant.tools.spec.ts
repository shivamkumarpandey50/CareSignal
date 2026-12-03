import { TOOL_DEFINITIONS, TOOLS_BY_NAME } from './assistant.tools';

// The model's tool arguments are untrusted input. These tests pin down what the schemas accept.
const schemaOf = (name: string) => {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool.schema;
};

describe('assistant tool schemas', () => {
  it('has exactly the five read-only tools', () => {
    expect([...TOOLS_BY_NAME.keys()].sort()).toEqual([
      'find_overdue_high_risk_patients',
      'get_alert_summary',
      'get_patient_risk',
      'list_open_alerts',
      'list_patients',
    ]);
  });

  it('fills the default limit and keeps it between 1 and 20', () => {
    const schema = schemaOf('list_patients');
    expect(schema.parse({})).toEqual({ limit: 10 });
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ limit: 21 }).success).toBe(false);
    expect(schema.safeParse({ limit: 2.5 }).success).toBe(false);
    expect(schema.safeParse({ limit: '5' }).success).toBe(false); // no silent type conversion
  });

  it('refuses arguments it does not know (strict), so the model cannot add filters', () => {
    expect(schemaOf('list_patients').safeParse({ tier: 'HIGH', where: { id: 'x' } }).success).toBe(false);
    expect(schemaOf('get_alert_summary').safeParse({ includeNames: true }).success).toBe(false);
  });

  it('accepts only real tiers', () => {
    expect(schemaOf('list_patients').safeParse({ tier: 'HIGH' }).success).toBe(true);
    expect(schemaOf('list_patients').safeParse({ tier: 'CRITICAL' }).success).toBe(false);
    // LOW risk never creates alerts, so the alerts tool does not accept it.
    expect(schemaOf('list_open_alerts').safeParse({ tier: 'LOW' }).success).toBe(false);
  });

  it('only takes patient refs like PATIENT_3, never ids, MRNs or names', () => {
    const schema = schemaOf('get_patient_risk');
    expect(schema.safeParse({ patientRef: 'PATIENT_3' }).success).toBe(true);
    for (const value of ['MRN-100041', '2e7f0d9f-2a70-4f32-93e8-412fefe65ffc', 'Shashi Banerjee', 'PATIENT_1; DROP TABLE']) {
      expect(schema.safeParse({ patientRef: value }).success).toBe(false);
    }
  });

  it('describes every tool to the model as JSON Schema with no extra properties allowed', () => {
    expect(TOOL_DEFINITIONS).toHaveLength(5);
    for (const definition of TOOL_DEFINITIONS) {
      expect(definition.description.length).toBeGreaterThan(20);
      expect(definition.parameters).toMatchObject({ type: 'object', additionalProperties: false });
      expect(definition.parameters).not.toHaveProperty('$schema');
    }
  });
});
