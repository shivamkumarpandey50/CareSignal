import { exactWord } from '../masking/masking.service';

export interface PatientIdentity {
  id: string;
  name: string;
  mrn: string;
}

export interface PatientRef extends PatientIdentity {
  /** e.g. "PATIENT_1": the only name the LLM ever sees for this patient. */
  ref: string;
}

const REF_PATTERN = /\bPATIENT_\d+\b/g;

/**
 * Pseudonyms for one assistant request.
 *
 * Tools give the LLM "PATIENT_1" instead of a name, MRN or database id. When the LLM wants
 * details about a patient it must use a ref it was given, so it can only look at patients
 * our own tools returned, never guess an id. At the end, refs in the answer are replaced
 * with the real names for the doctor, who is allowed to see them (and the read is audited).
 */
export class PatientRefs {
  private readonly byId = new Map<string, PatientRef>();
  private readonly byRef = new Map<string, PatientRef>();

  /** Same patient -> same ref for the whole request. */
  refFor(patient: PatientIdentity): string {
    const existing = this.byId.get(patient.id);
    if (existing) return existing.ref;
    const entry: PatientRef = { ...patient, ref: `PATIENT_${this.byId.size + 1}` };
    this.byId.set(patient.id, entry);
    this.byRef.set(entry.ref, entry);
    return entry.ref;
  }

  /** The database id behind a ref, or undefined if the LLM made the ref up. */
  idFor(ref: string): string | undefined {
    return this.byRef.get(ref)?.id;
  }

  /**
   * Free text (risk factor details, alert messages) can contain the patient's name, e.g. a red flag
   * "Ramesh lives alone" from a note. Replace the name, its parts and the MRN with the ref.
   */
  scrub(text: string, patient: PatientIdentity): string {
    const ref = this.refFor(patient);
    const values = [patient.name, patient.mrn, ...patient.name.split(/\s+/).filter((part) => part.length >= 3)];
    return values.reduce((result, value) => result.replace(exactWord(value), ref), text);
  }

  /** Patients whose ref appears in the text, in order of first appearance. */
  mentionedIn(text: string): PatientRef[] {
    const refs = new Set(text.match(REF_PATTERN) ?? []);
    return [...refs].map((ref) => this.byRef.get(ref)).filter((p): p is PatientRef => p !== undefined);
  }

  /** For the doctor: "PATIENT_1" -> "Asha Verma (MRN-100001)". Unknown refs stay as they are. */
  reveal(text: string): string {
    return text.replace(REF_PATTERN, (ref) => {
      const patient = this.byRef.get(ref);
      return patient ? `${patient.name} (${patient.mrn})` : ref;
    });
  }
}
