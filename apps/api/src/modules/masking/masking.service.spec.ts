import { MaskingService } from './masking.service';

const patient = { name: 'Ramesh Kumar Sharma', mrn: 'MRN-100042', phone: '+91 00000 00042' };

const note = `Patient: Ramesh Kumar Sharma    MRN: MRN-100042    Phone: +91 00000 00042
Mr. Sharma was admitted with breathlessness. Ramesh lives alone.
Daughter can be reached on 98765 43210 or priya.sharma@example.com. Old file MRN-099111.
Vitals at discharge: SpO2 89% on room air, BP 148/90 mmHg, Temp 37.1 C.
Discharge medications: Furosemide 40 mg twice daily.
Follow-up on 10 Dec 2026.`;

describe('MaskingService', () => {
  const masking = new MaskingService();

  it('removes the name, its parts, the MRN and the phone number', () => {
    const { text } = masking.mask(note, patient);

    for (const identifier of ['Ramesh', 'Kumar', 'Sharma', 'MRN-100042', '00000 00042']) {
      expect(text).not.toContain(identifier);
    }
    expect(text).toContain('[PATIENT_NAME_1]');
    expect(text).toContain('[PATIENT_MRN_1]');
    expect(text).toContain('[PATIENT_PHONE_1]');
  });

  it('also masks identifiers it was not told about (other phones, emails, MRNs)', () => {
    const { text } = masking.mask(note, patient);

    expect(text).not.toContain('98765 43210');
    expect(text).not.toContain('priya.sharma@example.com');
    expect(text).not.toContain('MRN-099111');
  });

  it('keeps the clinical content the LLM needs', () => {
    const { text } = masking.mask(note, patient);

    for (const clinical of ['SpO2 89%', 'BP 148/90 mmHg', 'Temp 37.1 C', 'Furosemide 40 mg', '10 Dec 2026']) {
      expect(text).toContain(clinical);
    }
  });

  it('round-trips: unmask(mask(text)) gives back the original text', () => {
    const { text, tokens } = masking.mask(note, patient);
    expect(masking.unmask(text, tokens)).toBe(note);
  });

  it('unmasks strings nested inside an extraction result', () => {
    const { tokens } = masking.mask(note, patient);
    const extracted = { redFlags: ['[PATIENT_NAME_3] lives alone'], vitals: [{ value: 89 }], confidence: 0.9 };

    expect(masking.unmask(extracted, tokens)).toEqual({
      redFlags: ['Sharma lives alone'],
      vitals: [{ value: 89 }],
      confidence: 0.9,
    });
  });

  it('handles a patient without a phone number', () => {
    const { text } = masking.mask('Seen: Asha Rao, MRN-100001.', { name: 'Asha Rao', mrn: 'MRN-100001', phone: null });
    expect(text).toBe('Seen: [PATIENT_NAME_1], [PATIENT_MRN_1].');
  });
});
