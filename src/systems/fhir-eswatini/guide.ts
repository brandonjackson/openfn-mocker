import type { SystemGuide } from '../types.js';
import { resourceExamples } from '../fhir/guide.js';

/** Sandbox guide for fhir-eswatini: the fhir server's examples, less those this adaptor has no function for. */
export const guide: SystemGuide = {
  title: 'FHIR Eswatini',
  docs: 'https://docs.openfn.org/adaptors/packages/fhir-eswatini-docs',
  blurb:
    "A FHIR R4 server standing in for Eswatini's national one, with the same clinic data as the fhir system. Takes the resources the adaptor's builders make and checks them against base R4, not against the country's own profiles.",
  auth: 'none / Basic / Bearer',
  examples: resourceExamples,
};
