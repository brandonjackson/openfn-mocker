import type { SystemGuide } from '../types.js';
import { resourceExamples } from '../fhir/guide.js';

/** Sandbox guide for fhir-4: the fhir server's examples, less those this adaptor has no function for. */
export const guide: SystemGuide = {
  title: 'FHIR R4 (fhir-4)',
  docs: 'https://docs.openfn.org/adaptors/packages/fhir-4-docs',
  blurb:
    'The same FHIR R4 server and clinic data as the fhir system, for the fhir-4 adaptor: read, search, create, update, delete and transaction Bundles. update() needs the id in the resource as well as in the reference, and a wrong code or date format is refused.',
  auth: 'none / Basic / Bearer',
  examples: resourceExamples,
};
