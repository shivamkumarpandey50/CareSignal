import { z } from 'zod';

// Zod schemas for the small part of FHIR R4 that CareSignal reads.
// They are "loose": a real FHIR resource has many more fields (meta, text, extension, ...),
// and those are allowed and ignored. Only the fields we use are checked.
// https://hl7.org/fhir/R4/

/** Most entries one import may contain. Bigger exports should be split into several bundles. */
export const MAX_BUNDLE_ENTRIES = 1000;

const coding = z.looseObject({
  system: z.string().optional(),
  code: z.string().optional(),
  display: z.string().optional(),
});

const codeableConcept = z.looseObject({
  coding: z.array(coding).optional(),
  text: z.string().optional(),
});

const reference = z.looseObject({ reference: z.string().optional() });

const quantity = z.looseObject({
  value: z.number().optional(),
  unit: z.string().optional(),
  system: z.string().optional(),
  code: z.string().optional(), // UCUM unit code, e.g. "[degF]", "mm[Hg]"
});

const period = z.looseObject({ start: z.string().optional(), end: z.string().optional() });

export const patientSchema = z.looseObject({
  resourceType: z.literal('Patient'),
  id: z.string().optional(),
  identifier: z
    .array(z.looseObject({ type: codeableConcept.optional(), system: z.string().optional(), value: z.string().optional() }))
    .optional(),
  name: z
    .array(
      z.looseObject({
        use: z.string().optional(),
        text: z.string().optional(),
        family: z.string().optional(),
        given: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  gender: z.string().optional(),
  birthDate: z.string().optional(),
  telecom: z
    .array(z.looseObject({ system: z.string().optional(), value: z.string().optional(), use: z.string().optional() }))
    .optional(),
});

export const conditionSchema = z.looseObject({
  resourceType: z.literal('Condition'),
  id: z.string().optional(),
  clinicalStatus: codeableConcept.optional(),
  verificationStatus: codeableConcept.optional(),
  code: codeableConcept.optional(),
  subject: reference.optional(),
});

export const encounterSchema = z.looseObject({
  resourceType: z.literal('Encounter'),
  id: z.string().optional(),
  status: z.string().optional(),
  class: coding.optional(), // R4: one Coding (R5 changed it to a list)
  subject: reference.optional(),
  period: period.optional(),
});

export const observationSchema = z.looseObject({
  resourceType: z.literal('Observation'),
  id: z.string().optional(),
  status: z.string().optional(),
  code: codeableConcept.optional(),
  subject: reference.optional(),
  effectiveDateTime: z.string().optional(),
  effectivePeriod: period.optional(),
  issued: z.string().optional(),
  valueQuantity: quantity.optional(),
  component: z.array(z.looseObject({ code: codeableConcept.optional(), valueQuantity: quantity.optional() })).optional(),
});

/**
 * The envelope. This part is strict: a request that is not a Bundle is rejected with 400.
 * Each resource inside is checked later, one by one, so one bad resource is reported and
 * skipped instead of failing the whole import.
 */
export const bundleSchema = z.looseObject({
  resourceType: z.literal('Bundle', { error: 'resourceType must be "Bundle"' }),
  type: z.enum(['collection', 'transaction', 'batch', 'searchset'], {
    error: 'type must be collection, transaction, batch or searchset',
  }),
  entry: z
    .array(
      z.looseObject({
        fullUrl: z.string().optional(),
        resource: z.looseObject({ resourceType: z.string(), id: z.string().optional() }),
      }),
    )
    .min(1, 'the bundle has no entries')
    .max(MAX_BUNDLE_ENTRIES, `a bundle may have at most ${MAX_BUNDLE_ENTRIES} entries`),
});

export type FhirBundle = z.infer<typeof bundleSchema>;
export type FhirEntry = FhirBundle['entry'][number];
export type FhirPatient = z.infer<typeof patientSchema>;
export type FhirCondition = z.infer<typeof conditionSchema>;
export type FhirEncounter = z.infer<typeof encounterSchema>;
export type FhirObservation = z.infer<typeof observationSchema>;
export type FhirCodeableConcept = z.infer<typeof codeableConcept>;
export type FhirQuantity = z.infer<typeof quantity>;
