import type { SandboxExample, SystemGuide } from '../types.js';

/**
 * Sandbox guide for the fhir system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */

const get = (path: string, label: string, id?: string): SandboxExample => ({ method: 'GET', path, label, ...(id ? { id } : {}) });
const send = (method: 'POST' | 'PUT' | 'PATCH', path: string, label: string, body: unknown, extra: Partial<SandboxExample> = {}): SandboxExample => ({
  method,
  path,
  label,
  body: JSON.stringify(body, null, 2),
  contentType: 'application/fhir+json',
  ...extra,
});
const form = (path: string, label: string, body: string): SandboxExample => ({ method: 'POST', path, label, body, contentType: 'application/x-www-form-urlencoded' });

const JANE = { reference: 'Patient/pat-1' };
const AMINATA = { reference: 'Patient/pat-3' };
const CLINIC = { reference: 'Organization/org-1' };
const code = (system: string, value: string, display: string) => ({ coding: [{ system, code: value, display }] });
const LOINC = 'http://loinc.org';
const HL7 = 'http://terminology.hl7.org/CodeSystem';

export const guide: SystemGuide = {
  title: 'FHIR (HAPI R4)',
  docs: 'https://docs.openfn.org/adaptors/packages/fhir-docs',
  blurb:
    'HL7 FHIR R4 server holding one small clinic. Accepts all 145 resource types and every R4 search parameter except composite ones, with _include, chaining, sorting and paging. Keeps versions (a deleted resource answers 410), does conditional writes, JSON and FHIRPath Patch, transactions with urn:uuid links, and operations such as $everything, $validate, $match and $submit. As on a real server, a PUT body needs its id, and a wrong code or date format is refused.',
  auth: 'none / Bearer',
  examples: [
    get('/metadata', 'CapabilityStatement: what the server supports', 'metadata'),

    /* ---- patients ---- */
    get('/Patient', 'Search all patients (searchset Bundle)'),
    get('/Patient/pat-1', 'Read one patient by id', 'read-patient'),
    get('/Patient?identifier=http://example.org/mrn|MRN-002', 'Find a patient by medical record number'),
    get('/Patient?name=Kamara', 'Search patients by name'),
    get('/Patient?birthdate=lt2000-01-01&_sort=-birthdate&_elements=name,birthDate', 'Adults, youngest first, only name and birth date'),
    get('/Patient?_has:Observation:patient:code=85354-9', 'Patients with a blood pressure reading'),
    form('/Patient/_search', 'The same search as a form POST (keeps names out of URLs)', 'family=doe&gender=female'),
    send(
      'POST',
      '/Patient',
      'Register a patient: 201 with a server-assigned id and meta',
      { resourceType: 'Patient', identifier: [{ system: 'http://example.org/mrn', value: 'MRN-100' }], name: [{ family: 'Sandbox', given: ['Ada'] }], gender: 'female', birthDate: '1990-01-01' },
      { id: 'create-patient' }
    ),
    send('PUT', '/Patient?identifier=http://example.org/mrn|MRN-100', 'Upsert by identifier: updates the match, or creates one', {
      resourceType: 'Patient',
      identifier: [{ system: 'http://example.org/mrn', value: 'MRN-100' }],
      name: [{ family: 'Sandbox', given: ['Ada', 'Marie'] }],
      gender: 'female',
      birthDate: '1990-01-01',
    }),
    send('PUT', '/Patient/pat-2', 'Update a patient by id (a new version)', {
      resourceType: 'Patient',
      id: 'pat-2',
      identifier: [{ system: 'http://example.org/mrn', value: 'MRN-002' }],
      active: true,
      name: [{ use: 'official', family: 'Smith', given: ['John', 'A'] }],
      gender: 'male',
      birthDate: '1988-07-22',
      telecom: [{ system: 'phone', value: '+232-76-000002', use: 'mobile' }],
      managingOrganization: CLINIC,
    }, { id: 'update-patient' }),
    send('PATCH', '/Patient/pat-1', 'Change one field with JSON Patch', [{ op: 'replace', path: '/telecom/0/value', value: '+232-76-000009' }], { contentType: 'application/json-patch+json' }),
    send('PATCH', '/Patient?identifier=http://example.org/mrn|MRN-003', 'Patch by identifier, with FHIRPath Patch', {
      resourceType: 'Parameters',
      parameter: [
        {
          name: 'operation',
          part: [
            { name: 'type', valueCode: 'replace' },
            { name: 'path', valueString: 'Patient.address[0].city' },
            { name: 'value', valueString: 'Freetown' },
          ],
        },
      ],
    }),
    get('/Patient/pat-1/_history', 'Every version of a patient'),
    get('/Patient/pat-1/_history/1', 'A patient as first recorded'),
    get('/Patient/_history?_count=5', 'Latest changes to any patient'),
    get('/Patient/pat-1/$everything', "A patient's whole record", 'everything'),
    get('/Patient/pat-1/Observation?code=85354-9', "Search one patient's compartment"),
    get('/Patient/pat-3/*', "Everything in a child's compartment"),
    send('POST', '/Patient/$match', 'Find likely duplicates of a patient', {
      resourceType: 'Parameters',
      parameter: [
        { name: 'resource', resource: { resourceType: 'Patient', name: [{ family: 'Doe', given: ['Jane'] }], birthDate: '1996-03-15' } },
        { name: 'count', valueInteger: 3 },
      ],
    }),
    send('POST', '/Observation/$validate', 'Check a resource without saving it (here: a missing status)', { resourceType: 'Observation', code: code(LOINC, '8867-4', 'Heart rate'), subject: JANE }),
    get('/RelatedPerson?patient=pat-3', "A child's caregivers"),
    get('/Group/group-1', 'A patient cohort'),
    get('/Group/group-1/$everything?_type=Observation', 'Observations for everyone in the cohort'),

    /* ---- staff and facilities ---- */
    get('/Practitioner?identifier=HW-1001', 'Find a health worker by staff number'),
    get('/Practitioner/prac-2', 'Read a health worker'),
    get('/Practitioner/prac-2/Encounter', 'Visits a doctor took part in'),
    get('/PractitionerRole?organization=org-1&_include=PractitionerRole:practitioner', 'Who works at a facility, with their details'),
    get('/Organization?type=pay', 'Find the insurers'),
    get('/Organization/org-1', 'Read a facility'),
    send('POST', '/Organization', 'Add a facility', { resourceType: 'Organization', active: true, name: 'Bo Government Hospital', identifier: [{ system: 'http://example.org/fhir/facility-id', value: 'OU_600' }] }),
    get('/Location?address-city=Ngelehun', 'Locations in a town'),
    get('/HealthcareService?organization=org-1', 'Services a facility offers'),
    get('/Device?organization=org-1', 'Devices a facility owns'),

    /* ---- visits ---- */
    get('/Encounter?patient=pat-1&date=ge2024-01-01', "A patient's visits since a date"),
    get('/Encounter/enc-1', 'Read a visit'),
    get('/Encounter/enc-1/$everything', 'All that was recorded at a visit'),
    get('/Encounter/enc-1/Observation', 'Observations made at a visit'),
    send('POST', '/Encounter', 'Record a visit', {
      resourceType: 'Encounter',
      status: 'finished',
      class: { system: `${HL7}/v3-ActCode`, code: 'AMB', display: 'ambulatory' },
      subject: JANE,
      period: { start: '2024-05-02T08:30:00Z', end: '2024-05-02T08:55:00Z' },
      serviceProvider: CLINIC,
    }),
    get('/EpisodeOfCare?patient=pat-1&status=active', 'Programmes a patient is enrolled in'),
    get('/Schedule?actor=Practitioner/prac-2', "A doctor's schedule"),
    get('/Slot?schedule=sched-1&status=free&_sort=start', 'Free appointment slots, soonest first'),
    get('/Appointment?patient=pat-1&status=booked', 'Booked appointments'),
    send('POST', '/Appointment', 'Book an appointment', {
      resourceType: 'Appointment',
      status: 'booked',
      start: '2030-01-07T09:30:00Z',
      end: '2030-01-07T10:00:00Z',
      slot: [{ reference: 'Slot/slot-2' }],
      participant: [{ actor: JANE, status: 'accepted' }],
    }),

    /* ---- clinical ---- */
    get('/Observation?patient=pat-1&category=vital-signs&_sort=-date', 'Vital signs, newest first', 'search-readings'),
    get('/Observation?component-value-quantity=gt150', 'Blood pressure readings over 150'),
    get('/Observation/$lastn?patient=pat-1&max=1', 'The latest reading of each kind'),
    send('POST', '/Observation', 'Record a body weight', {
      resourceType: 'Observation',
      status: 'final',
      category: [code(`${HL7}/observation-category`, 'vital-signs', 'Vital Signs')],
      code: code(LOINC, '29463-7', 'Body weight'),
      subject: JANE,
      effectiveDateTime: '2024-05-02',
      valueQuantity: { value: 61.5, unit: 'kg', system: 'http://unitsofmeasure.org', code: 'kg' },
    }),
    get('/Condition?patient=pat-1&clinical-status=active', 'Active diagnoses'),
    send('POST', '/Condition', 'Record a diagnosis', {
      resourceType: 'Condition',
      clinicalStatus: code(`${HL7}/condition-clinical`, 'active', 'Active'),
      code: { ...code('http://snomed.info/sct', '61462000', 'Malaria'), text: 'Malaria' },
      subject: { reference: 'Patient/pat-2' },
      onsetDateTime: '2024-03-08',
    }),
    get('/AllergyIntolerance?patient=pat-1', 'Allergies'),
    get('/Procedure?patient=pat-1&date=2024-02', 'Procedures in a month'),
    get('/ServiceRequest?status=active&priority=urgent', 'Urgent open referrals and orders'),
    send('POST', '/ServiceRequest', 'Order a lab test', { resourceType: 'ServiceRequest', status: 'active', intent: 'order', code: code(LOINC, '4548-4', 'Hemoglobin A1c'), subject: JANE, authoredOn: '2024-05-02T08:50:00Z' }),
    get('/Specimen?patient=pat-1', 'Specimens collected'),
    get('/DiagnosticReport?patient=pat-1&_include=DiagnosticReport:result', 'Lab reports with their results'),
    get('/CarePlan?patient=pat-1&status=active', 'Active care plans'),
    get('/Goal?patient=pat-1', 'Treatment goals'),
    get('/Task?owner=Practitioner/prac-1&status=requested', "A health worker's open tasks"),
    send('PATCH', '/Task/task-1', 'Mark a task as done', [{ op: 'replace', path: '/status', value: 'completed' }], { contentType: 'application/json-patch+json' }),

    /* ---- medicines and vaccines ---- */
    get('/MedicationRequest?patient=pat-1&_include=MedicationRequest:medication', 'Prescriptions with the medicine'),
    get('/MedicationDispense?prescription=MedicationRequest/rx-1', 'What was dispensed for a prescription'),
    get('/Medication?code=386864001', 'Find a medicine by code'),
    get('/Immunization?patient=pat-3&_sort=date', "A child's vaccines in order"),
    send('POST', '/Immunization', 'Record a vaccine dose', {
      resourceType: 'Immunization',
      status: 'completed',
      vaccineCode: code('http://hl7.org/fhir/sid/cvx', '62', 'HPV vaccine'),
      patient: AMINATA,
      occurrenceDateTime: '2024-04-15',
      lotNumber: 'HPV-1192',
      protocolApplied: [{ doseNumberPositiveInt: 2 }],
    }),
    get('/ImmunizationRecommendation?patient=pat-3', 'Vaccines due'),

    /* ---- insurance ---- */
    get('/Coverage?beneficiary=Patient/pat-1&status=active', 'Insurance cover'),
    send('POST', '/CoverageEligibilityRequest/$submit', 'Ask whether a policy is in force', {
      resourceType: 'CoverageEligibilityRequest',
      status: 'active',
      purpose: ['validation'],
      patient: JANE,
      created: '2024-05-02',
      insurer: { reference: 'Organization/org-2' },
      insurance: [{ coverage: { reference: 'Coverage/cov-1' } }],
    }),
    get('/CoverageEligibilityResponse?patient=pat-1', 'Eligibility answers'),
    get('/Claim/claim-1', 'Read a Claim (fhir getClaim())', 'read-claim'),
    get('/Claim?patient=pat-1&_include=Claim:patient', 'Claims with their patients'),
    send('POST', '/Claim/$submit', 'Submit a claim and get its ClaimResponse', {
      resourceType: 'Claim',
      status: 'active',
      type: code(`${HL7}/claim-type`, 'professional', 'Professional'),
      use: 'claim',
      patient: JANE,
      created: '2024-05-02',
      insurer: { reference: 'Organization/org-2' },
      provider: CLINIC,
      priority: { coding: [{ code: 'normal' }] },
      insurance: [{ sequence: 1, focal: true, coverage: { reference: 'Coverage/cov-1' } }],
      item: [{ sequence: 1, productOrService: { text: 'Outpatient consultation' }, net: { value: 30, currency: 'USD' } }],
    }),
    get('/ClaimResponse?request=Claim/claim-1', 'How a claim was settled'),

    /* ---- forms, documents, messages ---- */
    get('/Questionnaire?title=TB', 'Find a form'),
    get('/QuestionnaireResponse?questionnaire=http://example.org/fhir/Questionnaire/tb-screening', 'Answers to a form'),
    send('POST', '/QuestionnaireResponse', 'Submit answers to a form', {
      resourceType: 'QuestionnaireResponse',
      questionnaire: 'http://example.org/fhir/Questionnaire/tb-screening',
      status: 'completed',
      subject: JANE,
      authored: '2024-05-02T08:45:00Z',
      item: [{ linkId: 'cough', answer: [{ valueBoolean: false }] }],
    }),
    get('/DocumentReference?patient=pat-1', 'Documents on file'),
    get('/Binary/file-1', 'Download a document (base64 in `data`)'),
    get('/Composition?patient=pat-1', 'Visit summaries'),
    get('/Composition/summary-1/$document', 'A visit summary as one self-contained document'),
    get('/List/list-1', 'A worklist of patients'),
    get('/Patient?_list=list-1', 'The patients on that worklist'),
    get('/Consent?patient=pat-1&status=active', 'Consents given'),
    get('/Communication?recipient=Patient/pat-1', 'Messages sent to a patient'),
    send('POST', '/Subscription', 'Notify a webhook of new patients (stored; nothing is sent)', {
      resourceType: 'Subscription',
      status: 'requested',
      reason: 'Start an OpenFn workflow',
      criteria: 'Patient?',
      channel: { type: 'rest-hook', endpoint: 'https://app.openfn.example/i/webhook-id', payload: 'application/fhir+json' },
    }),
    get('/AuditEvent?date=2024-02-01', 'Who did what on a day'),
    get('/Provenance?target=Observation/obs-3', 'Where a reading came from'),

    /* ---- terminology and indicators ---- */
    get('/ValueSet/vs-maternal-visits/$expand', 'List the codes in a value set'),
    get('/ValueSet/$validate-code?url=http://example.org/fhir/ValueSet/maternal-visits&code=anc', 'Is this code allowed?'),
    get('/CodeSystem/$lookup?system=http://example.org/fhir/CodeSystem/visit-type&code=pnc', 'What does a code mean?'),
    get('/ConceptMap/$translate?system=http://example.org/fhir/CodeSystem/visit-type&code=pnc', 'Map a local code to SNOMED CT'),
    get('/Measure/measure-bp/$evaluate-measure?periodStart=2024-01-01&periodEnd=2024-12-31', 'Calculate an indicator'),
    get('/MeasureReport?measure=http://example.org/fhir/Measure/bp-recorded', 'Reported indicator values'),

    /* ---- across the server ---- */
    send(
      'POST',
      '',
      'Transaction: a patient and their visit, linked by urn:uuid, all or nothing',
      {
        resourceType: 'Bundle',
        type: 'transaction',
        entry: [
          { fullUrl: 'urn:uuid:61ebe359-bfdc-4613-8bf2-c5e300945f0a', resource: { resourceType: 'Patient', name: [{ family: 'Tx', given: ['Bundle'] }] }, request: { method: 'POST', url: 'Patient' } },
          {
            resource: {
              resourceType: 'Encounter',
              status: 'finished',
              class: { system: `${HL7}/v3-ActCode`, code: 'AMB' },
              subject: { reference: 'urn:uuid:61ebe359-bfdc-4613-8bf2-c5e300945f0a' },
            },
            request: { method: 'POST', url: 'Encounter' },
          },
        ],
      },
      { id: 'transaction' }
    ),
    send(
      'POST',
      '/Bundle',
      'Store a Bundle as a resource (it is not processed)',
      { resourceType: 'Bundle', type: 'collection', entry: [{ resource: { resourceType: 'Patient', name: [{ family: 'Kept' }] } }] },
      { id: 'store-bundle' }
    ),
    get('/?_type=Patient,Practitioner&_lastUpdated=gt2024-01-01&_count=5', 'Search two resource types at once'),
    form('/_search', 'Search every type by form POST', '_id=pat-1'),
    get('/_history?_count=5', 'Latest changes across the server'),
    send('POST', '/Patient/pat-1/$meta-add', 'Tag a patient as synced', {
      resourceType: 'Parameters',
      parameter: [{ name: 'meta', valueMeta: { tag: [{ system: 'http://example.org/fhir/tags', code: 'synced' }] } }],
    }),
    get('/Patient?_tag=http://example.org/fhir/tags|synced', 'Patients already synced'),
    get('/Patient/pat-1/$meta', 'Tags and profiles on a patient'),
    send('POST', '/Patient/pat-1/$meta-delete', 'Remove the tag', {
      resourceType: 'Parameters',
      parameter: [{ name: 'meta', valueMeta: { tag: [{ system: 'http://example.org/fhir/tags', code: 'synced' }] } }],
    }),
    { method: 'DELETE', path: '/Patient?identifier=http://example.org/mrn|MRN-100', label: 'Delete by identifier' },
    { method: 'DELETE', path: '/Appointment/appt-1', id: 'delete-appointment', label: 'Delete a resource (reading it then answers 410)' },
    get('/Appointment/appt-1', 'A deleted resource: 410 with an OperationOutcome'),
  ],
};

/**
 * The examples an adaptor with only read, search, create, update, delete and
 * uploadBundle can send (fhir-4 and the adaptors built on it): no `$` operations
 * by POST, patches, conditional writes or form-encoded searches.
 */
export const resourceExamples: SandboxExample[] = guide.examples.filter(({ method, path }) =>
  method === 'GET' ? !path.startsWith('/_') && !path.startsWith('/?') && path !== '/metadata' : /^(POST \/?[A-Z]?\w*|PUT \/\w+\/[\w-]+|DELETE \/\w+\/[\w-]+)$/.test(`${method} ${path}`)
);
