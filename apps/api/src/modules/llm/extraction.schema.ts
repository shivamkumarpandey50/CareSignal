import { z } from 'zod';
import { VitalType } from '../../generated/prisma/enums';

// Values outside these ranges are almost certainly a misread ("SpO2 890") or invented by the model.
// Rejecting them sends the output back to the model once, then to a human (NEEDS_REVIEW).
export const PLAUSIBLE_RANGE: Record<VitalType, [min: number, max: number]> = {
  SPO2: [50, 100],
  SYSTOLIC_BP: [50, 260],
  DIASTOLIC_BP: [30, 160],
  HEART_RATE: [20, 250],
  RESPIRATORY_RATE: [4, 60],
  TEMPERATURE: [30, 45],
  BLOOD_GLUCOSE: [20, 1000],
};

const vitalSchema = z
  .object({
    type: z.enum(VitalType),
    value: z.number(),
    unit: z.string().trim().min(1).max(20),
  })
  .refine(
    (vital) => {
      const [min, max] = PLAUSIBLE_RANGE[vital.type];
      return vital.value >= min && vital.value <= max;
    },
    { message: 'value is outside the plausible range for this vital type' },
  );

/**
 * The contract between the LLM and our database. Nothing the model returns is saved
 * unless it passes this schema. The same schema is turned into JSON Schema for the prompt,
 * so the instructions and the validation can never drift apart.
 */
export const extractionSchema = z.object({
  diagnoses: z.array(z.string().trim().min(1).max(200)).max(20),
  medications: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(100),
        dose: z.string().trim().max(50).nullable(),
        frequency: z.string().trim().max(100).nullable(),
      }),
    )
    .max(40),
  vitals: z.array(vitalSchema).max(30),
  /** YYYY-MM-DD, or null when the note gives no follow-up date. */
  followUpDate: z.iso.date().nullable(),
  redFlags: z.array(z.string().trim().min(1).max(200)).max(20),
  /** The model's own estimate (0-1) of how complete and correct the extraction is. */
  confidence: z.number().min(0).max(1),
});

export type Extraction = z.infer<typeof extractionSchema>;

export const EXTRACTION_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(extractionSchema, { io: 'input' }));

export const VITAL_UNITS: Record<VitalType, string> = {
  SPO2: '%',
  SYSTOLIC_BP: 'mmHg',
  DIASTOLIC_BP: 'mmHg',
  HEART_RATE: 'bpm',
  RESPIRATORY_RATE: 'breaths/min',
  TEMPERATURE: 'C',
  BLOOD_GLUCOSE: 'mg/dL',
};
