import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * openIMIS seed (health-insurance Digital Public Good). openIMIS exposes a FHIR
 * R4 API (api_fhir_r4) where insurees are Patients, policies are Contracts and
 * benefits are Coverages/Claims. A small, cross-referenced set is seeded so the
 * openimis adaptor's getFHIR reads return realistic bundles: three insurees, the
 * family (Group) two of them belong to, the health facility and insurer
 * (Organizations), a claim administrator (Practitioner), the district the
 * facility is in (Location), the insurance product (InsurancePlan), and one of
 * the CodeSystems openIMIS publishes for its own code lists.
 */

const IG = 'https://openimis.github.io/openimis_fhir_r4_ig';
const idType = (code: string) => ({ coding: [{ system: `${IG}/CodeSystem/openimis-identifiers`, code }] });

export function seed(store: DataStore, _config: SystemConfig): void {
  store.create('Patient', 'insuree-0001', {
    resourceType: 'Patient',
    id: 'insuree-0001',
    identifier: [
      { type: { coding: [{ system: 'https://openimis.github.io/openimis_fhir_r4_ig/CodeSystem/patient-identifier', code: 'Code' }] }, value: '070707070' },
    ],
    name: [{ use: 'official', family: 'Doe', given: ['Jane'] }],
    gender: 'female',
    birthDate: '1990-04-12',
    address: [{ district: 'Bo', state: 'Southern', country: 'SL' }],
  });
  store.create('Patient', 'insuree-0002', {
    resourceType: 'Patient',
    id: 'insuree-0002',
    identifier: [{ value: '080808080' }],
    name: [{ use: 'official', family: 'Kamara', given: ['Amina'] }],
    gender: 'female',
    birthDate: '1985-09-30',
    address: [{ district: 'Kenema', state: 'Eastern', country: 'SL' }],
  });

  // A third insuree, with no policy: the guide's update and delete examples work on this one.
  store.create('Patient', 'insuree-0003', {
    resourceType: 'Patient',
    id: 'insuree-0003',
    identifier: [{ type: idType('Code'), value: '090909090' }],
    name: [{ use: 'official', family: 'Sesay', given: ['Mohamed'] }],
    gender: 'male',
    birthDate: '1978-02-03',
    address: [{ district: 'Bo', state: 'Southern', country: 'SL' }],
  });

  // A family: openIMIS models it as a Group whose members are insurees.
  store.create('Group', 'family-0001', {
    resourceType: 'Group',
    id: 'family-0001',
    identifier: [{ type: idType('Code'), value: '070707070' }],
    active: true,
    type: 'person',
    actual: true,
    name: 'Doe',
    quantity: 2,
    member: [
      { entity: { reference: 'Patient/insuree-0001', type: 'Patient', display: '070707070' } },
      { entity: { reference: 'Patient/insuree-0002', type: 'Patient', display: '080808080' } },
    ],
  });

  store.create('Organization', 'hf-ngelehun', {
    resourceType: 'Organization',
    id: 'hf-ngelehun',
    identifier: [{ type: idType('Code'), value: 'NGCHC' }],
    type: [{ coding: [{ system: `${IG}/CodeSystem/organization-type`, code: 'prov', display: 'Healthcare Provider' }] }],
    name: 'Ngelehun CHC',
    address: [{ type: 'physical', district: 'Bo', state: 'Southern' }],
  });
  store.create('Organization', 'openimis', {
    resourceType: 'Organization',
    id: 'openimis',
    identifier: [{ type: idType('Code'), value: 'openIMIS' }],
    type: [{ coding: [{ system: `${IG}/CodeSystem/organization-type`, code: 'ins', display: 'Insurance Company' }] }],
    name: 'openIMIS Implementation',
  });

  store.create('Practitioner', 'claim-admin-0001', {
    resourceType: 'Practitioner',
    id: 'claim-admin-0001',
    identifier: [{ type: idType('Code'), value: 'NGCA01' }],
    name: [{ use: 'usual', family: 'Bangura', given: ['Isatu'] }],
    birthDate: '1988-06-21',
    qualification: [{ code: { coding: [{ system: `${IG}/CodeSystem/practitioner-qualification-type`, code: 'CA', display: 'Claim Administrator' }] } }],
  });

  store.create('Location', 'district-bo', {
    resourceType: 'Location',
    id: 'district-bo',
    identifier: [{ type: idType('Code'), value: 'BO' }],
    status: 'active',
    name: 'Bo',
    mode: 'instance',
    physicalType: { coding: [{ system: `${IG}/CodeSystem/location-type`, code: 'D', display: 'District' }] },
  });

  store.create('InsurancePlan', 'product-basic', {
    resourceType: 'InsurancePlan',
    id: 'product-basic',
    identifier: [{ type: idType('Code'), value: 'BASIC' }],
    status: 'active',
    type: [{ coding: [{ system: `${IG}/CodeSystem/insurance-plan-coverage-type`, code: 'medical', display: 'Medical' }] }],
    name: 'Basic Package',
    period: { start: '2024-01-01T00:00:00Z', end: '2030-12-31T00:00:00Z' },
    coverageArea: [{ reference: 'Location/district-bo', type: 'Location' }],
  });

  // One of the code lists openIMIS serves as a CodeSystem (GET CodeSystem/patient-profession/).
  store.create('CodeSystem', 'patient-profession', {
    resourceType: 'CodeSystem',
    id: 'patient-profession',
    url: `${IG}/CodeSystem/patient-profession`,
    name: 'PatientProfessionCS',
    title: 'Profession (Patient)',
    status: 'active',
    date: '2024-01-01T00:00:00Z',
    content: 'complete',
    count: 4,
    concept: [
      { code: '1', display: 'Household' },
      { code: '2', display: 'Employee' },
      { code: '3', display: 'Self-Employee' },
      { code: '4', display: 'Others' },
    ],
  });

  store.create('Contract', 'policy-0001', {
    resourceType: 'Contract',
    id: 'policy-0001',
    status: 'executed',
    subject: [{ reference: 'Patient/insuree-0001' }],
    term: [{ asset: [{ scope: { text: 'Basic Package' } }] }],
    author: { reference: 'Organization/hf-ngelehun' },
  });

  store.create('Coverage', 'coverage-0001', {
    resourceType: 'Coverage',
    id: 'coverage-0001',
    status: 'active',
    beneficiary: { reference: 'Patient/insuree-0001' },
    payor: [{ reference: 'Organization/openimis' }],
    period: { start: '2024-01-01', end: '2024-12-31' },
  });

  store.create('Claim', 'claim-0001', {
    resourceType: 'Claim',
    id: 'claim-0001',
    status: 'active',
    use: 'claim',
    patient: { reference: 'Patient/insuree-0001' },
    created: '2024-03-15',
    provider: { reference: 'Organization/hf-ngelehun' },
    total: { value: 25.0, currency: 'USD' },
  });
}
