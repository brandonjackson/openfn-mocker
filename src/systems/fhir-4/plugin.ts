import { fhirPlugin } from '../fhir/plugin.js';
import { guide } from './guide.js';
import { usage } from './usage.js';

/** FHIR R4 as the fhir-4 adaptor reaches it: the same server and seed as `fhir`. */
export default fhirPlugin({ name: 'fhir-4', usage, guide }, 'resources');
