// Each sample discharge note is linked to one synthetic patient whose age and
// chronic conditions match the story in the note.

export type RiskProfile = 'HIGH' | 'MEDIUM' | 'LOW';

export interface NoteCase {
  file: string;
  /** The tier we expect the risk engine to land on. Used only to shape seed data; never stored. */
  profile: RiskProfile;
  conditions: string[];
  ageRange: [min: number, max: number];
}

export const NOTE_CASES: NoteCase[] = [
  { file: '01-copd-exacerbation.txt', profile: 'HIGH', conditions: ['COPD', 'HYPERTENSION'], ageRange: [66, 82] },
  { file: '02-heart-failure.txt', profile: 'HIGH', conditions: ['CHF', 'ATRIAL_FIBRILLATION', 'CKD'], ageRange: [68, 85] },
  { file: '03-urosepsis.txt', profile: 'HIGH', conditions: ['DIABETES_T2', 'CKD'], ageRange: [70, 88] },
  { file: '04-post-pci.txt', profile: 'HIGH', conditions: ['CAD', 'DIABETES_T2', 'HYPERTENSION'], ageRange: [55, 70] },
  { file: '05-pneumonia-ckd.txt', profile: 'HIGH', conditions: ['CKD', 'DIABETES_T2'], ageRange: [67, 84] },
  { file: '06-tia-afib.txt', profile: 'HIGH', conditions: ['ATRIAL_FIBRILLATION', 'HYPERTENSION'], ageRange: [66, 80] },
  { file: '07-hyperglycemia.txt', profile: 'MEDIUM', conditions: ['DIABETES_T2', 'HYPERTENSION'], ageRange: [45, 62] },
  { file: '08-hypertensive-urgency.txt', profile: 'MEDIUM', conditions: ['HYPERTENSION'], ageRange: [48, 64] },
  { file: '09-asthma-exacerbation.txt', profile: 'MEDIUM', conditions: ['ASTHMA'], ageRange: [28, 50] },
  { file: '10-diabetic-cellulitis.txt', profile: 'MEDIUM', conditions: ['DIABETES_T2'], ageRange: [50, 66] },
  { file: '11-appendectomy.txt', profile: 'LOW', conditions: [], ageRange: [19, 35] },
  { file: '12-gastroenteritis.txt', profile: 'LOW', conditions: [], ageRange: [22, 45] },
  { file: '13-ankle-fracture.txt', profile: 'LOW', conditions: [], ageRange: [25, 50] },
  { file: '14-migraine.txt', profile: 'LOW', conditions: ['HYPOTHYROIDISM'], ageRange: [24, 42] },
  { file: '15-viral-fever.txt', profile: 'LOW', conditions: [], ageRange: [20, 40] },
];
