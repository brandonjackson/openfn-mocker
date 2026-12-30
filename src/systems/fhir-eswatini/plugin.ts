import { fhirPlugin } from '../fhir/plugin.js';
import { guide } from './guide.js';
import { usage } from './usage.js';

/**
 * The national FHIR R4 server the fhir-eswatini adaptor calls. The adaptor
 * re-exports fhir-4's operations and adds builders for the country's profiles,
 * so this is the `fhir` server and seed; the profiles themselves are not checked.
 */
export default fhirPlugin({ name: 'fhir-eswatini', usage, guide }, 'resources');
