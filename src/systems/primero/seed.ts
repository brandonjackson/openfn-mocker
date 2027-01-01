import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { examplePdf, examplePng } from '../shared/attachments.js';
import { TYPES, addDays, now, type Rec } from './model.js';

/**
 * A district child-protection programme: four cases with their incidents, referrals,
 * attachments and flags, a tracing request, a registry record, a family, and the
 * configuration (forms, lookups, locations, roles, users) they are checked against.
 */

/** Ids the examples name. */
export const ID = {
  jane: 'a4d1f9c2-3b7e-4e18-9c2a-8f6b1d0e5a73',
  kofi: '5e0b7d34-91ac-4f6e-8a27-3d9c6f1b2e48',
  amina: '7c92e5b0-4d1f-4a36-b8e9-60f2a7d3c915',
  samuel: '2f8a6c1e-07d5-4b93-9e4c-b1d7f3a05286',
  neglect: 'b7e2c4a1-5d3f-4a8e-9b1c-2e6f8a0d4c11',
  exploitation: 'c3f9a2d8-7e41-4b6c-a05d-91e8b2c7f6a4',
  referral: 'd5a8e1f0-2b6c-4f3d-8e7a-1c9b0f4e2d65',
  accepted: 'e1c7b3a9-6f24-4d80-a5b2-7d3e9f0c8641',
  transfer: '9b3d5f71-c8e2-4a06-b7d4-0f6a2e1c8b59',
  tracing: '6d2e8f4b-1a97-4c53-8b60-e5f9d7c30a12',
  trace: '8a5c1d7e-3f60-4b29-9d84-c2e7b6f0a135',
  registry: '3c7f9a15-e4b8-4d62-a1f3-98d0b5e6c274',
  family: '1d6b8e3f-5a90-4c72-8f1e-a7c4d2b9f036',
  member: '4f0e2a8d-b713-4e95-96c8-d1a5f7e3b062',
  detail: '0c9d7b5a-2e84-4f13-b6a0-5e8f3c1d7294',
  service: 'f6a1c8d3-9e57-4b20-8d3f-2b7e0c4a9516',
  alert: 'ad4e7c92-60b1-4f38-a9d5-1e3f8b7c2065',
  webhook: 'c0b8f5e2-7d31-4a69-9e0c-6f2d4b8a1e73',
  request: '71e4c9d6-2b8f-4a35-90e7-d3f6a1c8b502',
  relationship: 'b4f7e1a9-c350-4d86-8a2e-6c9d0f5b3e17',
  incidentAlert: 'e92d5b7c-08f3-4c61-b7a4-3f1e6d9a8c50',
} as const;

const CP = 'primeromodule-cp';
const t = (en: string): Rec => ({ en, fr: '', ar: '' });

/** `name:type[:lookup]`; a trailing `*` on the type makes a select multiple. */
function fields(specs: string[], form: number): Rec[] {
  const TYPE: Rec = { text: 'text_field', area: 'textarea', num: 'numeric_field', date: 'date_field', tick: 'tick_box', select: 'select_box', photo: 'photo_upload_box', doc: 'document_upload_box', sub: 'subform' };
  return specs.map((spec, i) => {
    const [name, kind, source] = spec.split(':');
    const label = name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    return {
      id: form * 100 + i + 1, name, type: TYPE[kind.replace('*', '')], form_section_id: form, order: i, visible: true, mobile_visible: true, editable: true, disabled: false, required: false,
      multi_select: kind.endsWith('*'), show_on_minify_form: i < 3, matchable: false, display_name: t(label),
      ...(kind === 'sub' ? { subform_section_id: Number(source) } : source ? { option_strings_source: source === 'Location' ? source : `lookup ${source}` } : {}),
    };
  });
}
export function makeForm(id: number, unique_id: string, name: string, parent_form: string, specs: string[], nested = false): Rec {
  return {
    id, unique_id, name: t(name), parent_form, visible: !nested, is_nested: nested, editable: true, core_form: id < 100, order: id, order_form_group: id, order_subform: 0, form_group_id: unique_id,
    is_first_tab: false, mobile_form: true, module_ids: nested ? [] : [CP], collapsed_field_names: [], fields: fields(specs, id), created_at: now(), updated_at: now(),
  };
}

const lookup = (id: number, unique_id: string, name: string, values: string[], locked = false): Rec =>
  ({ id, unique_id, name: t(name), locked, values: values.map((v) => ({ id: v, display_text: t(v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())) })) });

export function seed(store: DataStore, _config: SystemConfig): void {
  const put = (collection: string, rows: Rec[]) => rows.forEach((r) => store.create(collection, String(r.id), r));
  /** A stored record: client fields plus everything Primero stamps on it. */
  const record = (type: string, id: string, created: string, owner: string, data: Rec): Rec => {
    const d = TYPES[type];
    const at = `${created}T09:00:00.000Z`;
    return {
      id, unique_identifier: id, short_id: id.slice(-7), [d.long]: id, [d.display]: id.slice(-7), record_state: true, status: 'open', module_id: CP,
      owned_by: owner, owned_by_agency_id: owner === 'social_worker2' ? 'agency-moh' : 'agency-unicef', owned_by_groups: ['usergroup-primero-cp'], associated_user_names: [owner],
      created_at: at, created_by: owner, created_organization: 'agency-unicef', last_updated_at: at, last_updated_by: owner, ...data,
    };
  };

  put('cases', [
    record('cases', ID.jane, '2024-01-15', 'caseworker1', {
      name: 'Jane Doe', name_first: 'Jane', name_last: 'Doe', age: 12, date_of_birth: '2011-06-02', sex: 'female', protection_concerns: ['neglect'], risk_level: 'high', registration_date: '2024-01-15',
      national_id_no: 'SL-2011-0417', location_current: 'SL0101', telephone_current: '+23276000111', consent_for_services: true, disclosure_other_orgs: true, workflow: 'service_provision', family_id: ID.family, family_member_id: null,
      family_details_section: [{ unique_id: ID.detail, relation_name: 'Mariama Doe', relation: 'sister', relation_age: 9, relation_sex: 'female' }],
      services_section: [{ unique_id: ID.service, service_type: 'psychosocial_service', service_appointment_date: addDays(3), service_implementing_agency_individual: 'social_worker2', service_status_referred: true }],
    }),
    record('cases', ID.kofi, '2024-02-03', 'caseworker2', {
      name: 'Kofi Mensah', name_first: 'Kofi', name_last: 'Mensah', age: 9, sex: 'male', protection_concerns: ['abandonment', 'separated'], risk_level: 'medium', registration_date: '2024-02-03',
      location_current: 'SL0102', consent_for_services: true, disclosure_other_orgs: false, workflow: 'new',
    }),
    record('cases', ID.amina, '2024-03-21', 'caseworker1', {
      name: 'Amina Sesay', name_first: 'Amina', name_last: 'Sesay', age: 15, sex: 'female', protection_concerns: ['sexual_abuse', 'exploitation'], risk_level: 'high', registration_date: '2024-03-21',
      location_current: 'SL0101', consent_for_services: true, disclosure_other_orgs: true, workflow: 'assessment', transferred_to_users: [],
    }),
    record('cases', ID.samuel, '2024-04-10', 'primero', {
      name: 'Samuel Kamara', name_first: 'Samuel', name_last: 'Kamara', age: 7, sex: 'male', protection_concerns: ['physical_abuse'], risk_level: 'low', registration_date: '2024-04-10',
      location_current: 'SL0102', consent_for_services: false, disclosure_other_orgs: false, workflow: 'new', assessment_due_date: addDays(-2), case_plan_due_date: addDays(5),
    }),
  ]);
  put('incidents', [
    record('incidents', ID.neglect, '2024-01-20', 'caseworker1', { incident_case_id: ID.jane, incident_date: '2024-01-20', date_of_first_report: '2024-01-21', description: 'Child found without adequate care at home.', cp_incident_violence_type: 'neglect', age: 12, sex: 'female' }),
    record('incidents', ID.exploitation, '2024-03-25', 'caseworker1', { incident_date: '2024-03-25', date_of_first_report: '2024-03-26', description: 'Reported exploitation at place of work.', cp_incident_violence_type: 'exploitation', age: 15, sex: 'female' }),
  ]);
  put('tracing_requests', [record('tracing_requests', ID.tracing, '2024-02-10', 'caseworker1', { relation_name: 'Ama Mensah', relation: 'mother', inquiry_date: '2024-02-10', relation_telephone: '+23276000222' })]);
  put('traces', [{ id: ID.trace, tracing_request_id: ID.tracing, name: 'Kofi Mensah', age: 9, sex: 'male', relation: 'son', matched_case_id: null }]);
  put('registry_records', [record('registry_records', ID.registry, '2024-01-10', 'caseworker1', { registry_type: 'farmer', registry_no: 'REG-00017', name: 'Ibrahim Doe', sex: 'male', location_current: 'SL0101', registration_date: '2024-01-10' })]);
  put('families', [record('families', ID.family, '2024-01-15', 'caseworker1', {
    family_number: 'FAM-0042', family_name: 'Doe', family_size: 4, family_registration_date: '2024-01-15', family_location_current: 'SL0101', family_notes: 'Living with an aunt in Bo.',
    family_members: [{ unique_id: ID.member, relation_name: 'Mohamed Doe', relation_age: 14, relation_sex: 'male', family_relationship: 'brother' }],
  })]);

  const moved = (id: string, type: string, record_id: string, status: string, x: Rec): Rec => ({
    id, type, record_id, record_type: 'case', status, transitioned_by: 'caseworker1', transitioned_by_user_agency: 'agency-unicef', transitioned_by_user_groups: ['usergroup-primero-cp'],
    record_owned_by: 'caseworker1', record_owned_by_agency: 'agency-unicef', record_owned_by_groups: ['usergroup-primero-cp'], consent_overridden: false, consent_individual_transfer: false, allow_case_creation: false, remote: false, data: {}, created_at: '2024-02-01T10:00:00.000Z', ...x,
  });
  put('transitions', [
    moved(ID.referral, 'Referral', ID.jane, 'in_progress', { transitioned_to: 'social_worker2', service: 'psychosocial_service', service_record_id: ID.service, notes: 'Home visit needed.' }),
    moved(ID.accepted, 'Referral', ID.amina, 'accepted', { transitioned_to: 'health_worker1', service: 'health_medical_service', notes: 'Medical assessment.', responded_at: '2024-03-28T08:30:00.000Z' }),
    moved(ID.transfer, 'Transfer', ID.amina, 'in_progress', { transitioned_to: 'social_worker2', notes: 'Family moved to Kenema.' }),
    moved(ID.request, 'TransferRequest', ID.jane, 'in_progress', { transitioned_by: 'caseworker2', transitioned_to: 'caseworker1', consent_individual_transfer: true, notes: 'The family now lives in our area.' }),
  ]);

  put('attachments', [
    { id: 1, record_type: 'cases', record_id: ID.jane, field_name: 'photos', attachment_type: 'image', file_name: 'jane-doe.png', content_type: 'image/png', date: '2024-01-15', description: 'Registration photo', is_current: true, comments: null,
      base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' },
    { id: 2, record_type: 'cases', record_id: ID.jane, field_name: 'other_documents', attachment_type: 'document', file_name: 'social-worker-assessment.docx', content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', date: '2024-01-22', description: 'Initial assessment', is_current: true, comments: null,
      base64: Buffer.from('PK mock docx').toString('base64') },
    { id: 3, record_type: 'incidents', record_id: ID.neglect, field_name: 'other_documents', attachment_type: 'document', file_name: 'police-report.pdf', content_type: 'application/pdf', date: '2024-01-22', description: 'Police report', is_current: true, comments: null, base64: examplePdf.base64 },
    { id: 4, record_type: 'tracing_requests', record_id: ID.tracing, field_name: 'photos', attachment_type: 'image', file_name: 'kofi-2022.png', content_type: 'image/png', date: '2024-02-10', description: 'Photo from the mother', is_current: true, comments: null, base64: examplePng.base64 },
  ]);
  const flag = (id: number, record_type: string, record_id: string, date: string, message: string): Rec =>
    ({ id, record_type, record_id, date, message, flagged_by: 'caseworker1', removed: false, unflag_message: null, unflagged_by: null, unflagged_date: null, created_at: `${date}T09:00:00.000Z`, system_generated_followup: false });
  put('flags', [
    flag(1, 'cases', ID.jane, '2024-01-16', 'Follow up on school enrolment'), flag(2, 'incidents', ID.neglect, '2024-01-23', 'Waiting for the police report'), flag(3, 'tracing_requests', ID.tracing, '2024-02-12', 'Call the mother back'),
    flag(4, 'registry_records', ID.registry, '2024-01-11', 'Check the phone number'), flag(5, 'families', ID.family, '2024-01-17', 'Confirm the household size'),
  ]);
  put('case_relationships', [{ id: ID.relationship, from_case_id: ID.amina, to_case_id: ID.samuel, primary: false, disabled: false }]);
  put('alerts', [{ id: ID.alert, unique_id: ID.alert, record_type: 'cases', record_id: ID.amina, alert_for: 'transfer_request', type: 'transfer', date: '2024-02-01', form_unique_id: 'transfers_assignments' },
    { id: ID.incidentAlert, unique_id: ID.incidentAlert, record_type: 'incidents', record_id: ID.neglect, alert_for: 'field_change', type: 'notes', date: '2024-01-24', form_unique_id: 'cp_incident_form' }]);
  put('histories', [{ id: 1, record_collection: 'cases', record_id: ID.jane, datetime: '2024-01-15T09:00:00Z', user_name: 'caseworker1', action: 'create', record_changes: [{ name_first: { from: null, to: 'Jane' } }, { age: { from: null, to: 12 } }] }]);
  put('audit_logs', [
    { id: 1, action: 'login', record_type: 'user', record_id: '2', user_name: 'caseworker1', timestamp: '2024-01-15T08:55:00.000Z', resource_url: '/api/v2/tokens' },
    { id: 2, action: 'show', record_type: 'child', record_id: ID.jane, user_name: 'caseworker1', timestamp: '2024-01-16T09:10:00.000Z', resource_url: `/api/v2/cases/${ID.jane}` },
  ]);

  // ------------------------------------------------------------ configuration
  put('forms', [
    makeForm(1, 'basic_identity', 'Basic Identity', 'case', [
      'case_id:text', 'name:text', 'name_first:text', 'name_middle:text', 'name_last:text', 'name_nickname:text', 'hidden_name:tick', 'sex:select:lookup-gender', 'age:num', 'date_of_birth:date', 'estimated:tick', 'registration_date:date',
      'national_id_no:text', 'unhcr_individual_no:text', 'other_id_no:text', 'location_current:select:Location', 'address_current:area', 'telephone_current:text',
    ]),
    makeForm(2, 'family_details', 'Family Details', 'case', ['family_number:text', 'family_size:num', 'family_notes:area', 'family_details_section:sub:20']),
    makeForm(3, 'protection_concerns', 'Protection Concerns', 'case', ['protection_concerns:select*:lookup-protection-concerns', 'risk_level:select:lookup-risk-level', 'concern_details:area']),
    makeForm(4, 'consent', 'Data Confidentiality', 'case', ['consent_for_services:tick', 'disclosure_other_orgs:tick', 'consent_for_tracing:tick']),
    makeForm(5, 'services', 'Services', 'case', ['services_section:sub:21']),
    makeForm(6, 'case_plan', 'Case Plan', 'case', ['assessment_due_date:date', 'assessment_requested_on:date', 'case_plan_due_date:date', 'date_case_plan:date', 'date_closure:date', 'closure_reason:text', 'closure_notes:area']),
    makeForm(7, 'photos_and_documents', 'Photos and Documents', 'case', ['photos:photo', 'other_documents:doc']),
    makeForm(8, 'cp_incident_form', 'Incident', 'incident', ['incident_date:date', 'date_of_first_report:date', 'description:area', 'cp_incident_violence_type:select:lookup-protection-concerns', 'incident_location:select:Location', 'age:num', 'sex:select:lookup-gender']),
    makeForm(9, 'tracing_request_inquirer', 'Inquirer', 'tracing_request', ['relation_name:text', 'relation:text', 'relation_telephone:text', 'inquiry_date:date', 'tracing_request_subform_section:sub:22']),
    makeForm(10, 'registry_details', 'Registry Details', 'registry_record', ['registry_type:select:lookup-registry-type', 'registry_no:text', 'name:text', 'sex:select:lookup-gender', 'location_current:select:Location', 'registration_date:date', 'telephone_current:text']),
    makeForm(11, 'family_overview', 'Family Overview', 'family', ['family_number:text', 'family_name:text', 'family_size:num', 'family_notes:area', 'family_registration_date:date', 'family_location_current:select:Location', 'family_members:sub:23']),
    makeForm(20, 'family_details_section', 'Nested Family Details', 'case', ['relation_name:text', 'relation:text', 'relation_age:num', 'relation_sex:select:lookup-gender', 'relation_is_caregiver:tick'], true),
    makeForm(21, 'services_section', 'Nested Services', 'case', ['service_type:select:lookup-service-type', 'service_appointment_date:date', 'service_implementing_agency_individual:text', 'service_implemented:text', 'service_implemented_day_time:text', 'service_status_referred:tick', 'note_on_referral_from_provider:area'], true),
    makeForm(22, 'tracing_request_subform_section', 'Nested Traces', 'tracing_request', ['name:text', 'age:num', 'sex:select:lookup-gender', 'relation:text'], true),
    makeForm(23, 'family_members', 'Nested Family Members', 'family', ['relation_name:text', 'relation_age:num', 'relation_sex:select:lookup-gender', 'family_relationship:text'], true),
  ]);
  put('lookups', [
    lookup(1, 'lookup-risk-level', 'Risk Level', ['high', 'medium', 'low']),
    lookup(2, 'lookup-protection-concerns', 'Protection Concerns', ['neglect', 'abandonment', 'sexual_abuse', 'physical_abuse', 'physical_violence', 'exploitation', 'unaccompanied', 'separated', 'trafficking', 'child_marriage']),
    lookup(3, 'lookup-gender', 'Gender', ['male', 'female'], true),
    lookup(4, 'lookup-service-type', 'Service Type', ['safehouse_service', 'health_medical_service', 'psychosocial_service', 'police_other_service', 'education_service'], true),
    lookup(5, 'lookup-registry-type', 'Registry Type', ['farmer', 'foster_care', 'individual']),
  ]);
  const place = (id: number, type: string, hierarchy: string[], name: string): Rec => ({ id, code: hierarchy.at(-1), type, hierarchy, placename: t(name), disabled: false });
  put('locations', [place(1, 'country', ['SL'], 'Sierra Leone'), place(2, 'province', ['SL', 'SL01'], 'Southern Province'), place(3, 'district', ['SL', 'SL01', 'SL0101'], 'Bo'), place(4, 'district', ['SL', 'SL01', 'SL0102'], 'Pujehun')]);
  const agency = (id: number, unique_id: string, agency_code: string, name: string, services: string[]): Rec => ({
    id, unique_id, agency_code, order: id, name: t(name), description: t(''), telephone: null, services, logo_enabled: false, pdf_logo_option: false, terms_of_use_enabled: false, terms_of_use_uploaded_at: null, disabled: false, contact_email: null, contact_name: null, contact_phone: null, notes: null,
  });
  put('agencies', [agency(1, 'agency-unicef', 'UN', 'UNICEF', ['safehouse_service', 'psychosocial_service']), agency(2, 'agency-moh', 'MOH', 'Ministry of Health', ['health_medical_service'])]);
  const role = (id: number, unique_id: string, name: string, group_permission: string, permissions: Rec, x: Rec = {}): Rec => ({
    id, unique_id, name, description: null, group_permission, referral_authorization: false, referral: true, transfer: true, disabled: false, is_manager: false, reporting_location_level: null, module_unique_ids: [CP],
    form_section_read_write: { basic_identity: 'rw', protection_concerns: 'rw', services: 'rw' }, permissions, ...x,
  });
  put('roles', [
    role(1, 'role-superuser', 'Superuser', 'all', { case: ['manage'], incident: ['manage'], user: ['manage'], agency: ['manage'], webhook: ['manage'] }, { is_manager: true, referral: false, transfer: false }),
    role(2, 'role-cp-case-worker', 'CP Case Worker', 'self', { case: ['read', 'create', 'write', 'flag', 'referral', 'transfer', 'receive_referral', 'receive_transfer'], incident: ['read', 'create', 'write'] }),
    role(3, 'role-cp-service-provider', 'CP Service Provider', 'self', { case: ['read', 'receive_referral'] }, { transfer: false, referral_authorization: true }),
  ]);
  put('user_groups', [{ id: 1, unique_id: 'usergroup-primero-cp', name: 'Primero CP', disabled: false, description: 'Child protection teams', core_resource: true, agency_unique_ids: ['agency-unicef', 'agency-moh'] }]);
  const user = (id: number, user_name: string, full_name: string, agency_id: number, role_unique_id: string, services: string[]): Rec => ({
    id, user_name, full_name, code: `U${id}`, email: `${user_name}@example.org`, phone: null, position: 'Case management', agency_id, agency_office: null, location: 'SL01', services, locale: 'en', time_zone: 'UTC', role_unique_id,
    user_group_unique_ids: ['usergroup-primero-cp'], send_mail: false, disabled: false, self_registered: false, unverified: false, duplicate: false, created_at: '2023-11-01T08:00:00.000Z', updated_at: '2023-11-01T08:00:00.000Z',
  });
  put('users', [
    user(1, 'primero', 'System Administrator', 1, 'role-superuser', []),
    user(2, 'caseworker1', 'Fatu Bangura', 1, 'role-cp-case-worker', []),
    user(3, 'caseworker2', 'Joseph Conteh', 1, 'role-cp-case-worker', []),
    user(4, 'social_worker2', 'Hawa Koroma', 2, 'role-cp-case-worker', ['psychosocial_service']),
    user(5, 'health_worker1', 'Abu Turay', 2, 'role-cp-service-provider', ['health_medical_service']),
    user(6, 'primero_cp', 'CP Manager', 1, 'role-cp-case-worker', ['safehouse_service']),
  ]);
  put('primero_modules', [{ id: 1, unique_id: CP, name: 'CP', description: 'Child Protection', associated_record_types: ['case', 'incident', 'tracing_request', 'registry_record', 'family'], form_section_unique_ids: ['basic_identity', 'protection_concerns', 'services'], creation_field_map: null, field_map: { fields: [{ source: 'age', target: 'age' }, { source: 'sex', target: 'sex' }], map_to: CP }, module_options: { workflow_status_indicator: true } }]);
  put('webhooks', [{ id: ID.webhook, events: ['case.update'], url: 'https://app.openfn.org/i/00000000-0000-4000-8000-000000000000', role_unique_id: 'role-superuser', metadata: {} }]);
  put('reports', [{ id: 1, name: t('Cases by sex and risk level'), description: t('Open cases'), graph: true, graph_type: 'bar', exclude_empty_rows: false, record_type: 'case', module_id: CP, group_dates_by: 'date', group_ages: false, editable: true, disabled: false, filters: [{ attribute: 'status', value: ['open'] }],
    fields: [{ name: 'sex', display_name: t('Sex'), position: { type: 'horizontal', order: 0 } }, { name: 'risk_level', display_name: t('Risk level'), position: { type: 'vertical', order: 0 } }] }]);
  put('saved_searches', [{ id: 1, name: 'High risk girls', record_type: 'cases', user_id: 1, filters: [{ name: 'risk_level', value: ['high'] }, { name: 'sex', value: ['female'] }] }]);
  put('exports', [{ id: 1, status: 'job.status.complete', owned_by: 'primero', started_on: '2024-04-30T18:00:00.000Z', completed_on: '2024-04-30T18:00:04.000Z', record_type: 'case', export_format: 'csv', file_name: 'cases-april-2024',
    csv: `id,name,sex,age\n${ID.jane},Jane Doe,female,12\n${ID.kofi},Kofi Mensah,male,9\n` }]);
  put('contact_information', [{ id: 1, name: 'Programme support desk', organization: 'UNICEF', phone: '+23276000333', email: 'support@example.org', location: 'Freetown', position: 'Support officer', other_information: null, support_forum: null }]);
  put('codes_of_conduct', [{ id: 1, title: 'Code of conduct', content: 'Keep every child\'s information confidential.', created_on: '2023-11-01T08:00:00.000Z', created_by: 'primero' }]);
}
