import { EncounterType, VitalType } from '../../generated/prisma/enums';

// Translation tables from standard medical codes to CareSignal's own values.
// Anything not listed here is skipped and reported, never guessed.

export const SYSTEM = {
  LOINC: 'http://loinc.org',
  SNOMED: 'http://snomed.info/sct',
  ICD10: ['http://hl7.org/fhir/sid/icd-10', 'http://hl7.org/fhir/sid/icd-10-cm'],
  /** HL7 identifier types; "MR" means medical record number. */
  IDENTIFIER_TYPE: 'http://terminology.hl7.org/CodeSystem/v2-0203',
  ENCOUNTER_CLASS: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
  CONDITION_CLINICAL: 'http://terminology.hl7.org/CodeSystem/condition-clinical',
} as const;

/** LOINC code -> vital. Blood pressure usually arrives as one panel with two parts (components). */
export const LOINC_VITALS: Record<string, VitalType> = {
  '59408-5': VitalType.SPO2, // oxygen saturation by pulse oximetry
  '2708-6': VitalType.SPO2, // oxygen saturation in arterial blood
  '8480-6': VitalType.SYSTOLIC_BP,
  '8462-4': VitalType.DIASTOLIC_BP,
  '8867-4': VitalType.HEART_RATE,
  '9279-1': VitalType.RESPIRATORY_RATE,
  '8310-5': VitalType.TEMPERATURE, // body temperature
  '8331-1': VitalType.TEMPERATURE, // oral temperature
  '2339-0': VitalType.BLOOD_GLUCOSE, // glucose, blood (mass/volume)
  '2345-7': VitalType.BLOOD_GLUCOSE, // glucose, serum or plasma (mass/volume)
  '15074-8': VitalType.BLOOD_GLUCOSE, // glucose, blood (moles/volume)
};

/** Blood pressure panel: the systolic and diastolic values are inside `component`. */
export const LOINC_BP_PANEL = '85354-9';

/** SNOMED CT code -> our condition code. */
export const SNOMED_CONDITIONS: Record<string, string> = {
  '38341003': 'HYPERTENSION',
  '44054006': 'DIABETES_T2',
  '13645005': 'COPD',
  '42343007': 'CHF', // congestive heart failure
  '84114007': 'CHF', // heart failure
  '709044004': 'CKD',
  '53741008': 'CAD',
  '195967001': 'ASTHMA',
  '49436004': 'ATRIAL_FIBRILLATION',
  '40930008': 'HYPOTHYROIDISM',
};

/** ICD-10 category (first 3 characters) -> our condition code. "E11.9" matches "E11". */
export const ICD10_CONDITIONS: Record<string, string> = {
  I10: 'HYPERTENSION',
  E11: 'DIABETES_T2',
  J44: 'COPD',
  I50: 'CHF',
  N18: 'CKD',
  I25: 'CAD',
  J45: 'ASTHMA',
  I48: 'ATRIAL_FIBRILLATION',
  E03: 'HYPOTHYROIDISM',
};

/** Encounter.class code -> encounter type. */
export const ENCOUNTER_CLASSES: Record<string, EncounterType> = {
  IMP: EncounterType.INPATIENT, // inpatient
  ACUTE: EncounterType.INPATIENT,
  NONAC: EncounterType.INPATIENT,
  OBSENC: EncounterType.INPATIENT, // observation stay
  EMER: EncounterType.EMERGENCY,
  AMB: EncounterType.OUTPATIENT, // ambulatory
  VR: EncounterType.OUTPATIENT, // virtual
  HH: EncounterType.OUTPATIENT, // home health
};

type Converter = (value: number) => number;
const same: Converter = (value) => value;

/**
 * Units each vital may arrive in, keyed by UCUM code (preferred) or the display unit,
 * with the conversion into the unit CareSignal stores (see VITAL_UNITS).
 * A unit that is not listed is skipped: a wrong conversion would be worse than no value.
 */
export const UNIT_CONVERSIONS: Record<VitalType, Record<string, Converter>> = {
  SPO2: { '%': same },
  SYSTOLIC_BP: { 'mm[Hg]': same, mmHg: same },
  DIASTOLIC_BP: { 'mm[Hg]': same, mmHg: same },
  HEART_RATE: { '/min': same, '{beats}/min': same, 'beats/min': same, bpm: same },
  RESPIRATORY_RATE: { '/min': same, '{breaths}/min': same, 'breaths/min': same },
  TEMPERATURE: {
    Cel: same,
    C: same,
    '°C': same,
    '[degF]': (f) => ((f - 32) * 5) / 9,
    F: (f) => ((f - 32) * 5) / 9,
    '°F': (f) => ((f - 32) * 5) / 9,
  },
  // 1 mmol/L of glucose is about 18 mg/dL (molar mass 180 g/mol).
  BLOOD_GLUCOSE: { 'mg/dL': same, 'mmol/L': (mmol) => mmol * 18 },
};
