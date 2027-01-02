import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

export const DEFAULT_DOMAIN = 'test-project';
export const DEFAULT_APP_ID = 'app-001';
export const BULK_JOB_ID = '5f0c3a9e2b7d4e1fa6c8d9b0e1f2a3b4';
export const FACILITY_TABLE_ID = 'bcf49791f7f04f09bd46262097e107f2';
export const DATA_SOURCE_ID = 'd1a7c0e94b5f4a0c8e2f6b3d5c9a1e70';
export const UPLOAD_ID = '8c1d2f60-4f1e-4c55-9a55-0d6f7e1b2a90';
export const PATIENT_XMLNS = 'http://openrosa.org/formdesigner/PATIENT-REG-FORM';
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** CommCare writes most timestamps without a zone. */
export const naive = (iso: string) => iso.replace(/\.\d+Z$|Z$/, '.000000');

/**
 * A stored case. The name, type, owner, external id and opening date sit under
 * `properties`, as Case API v1 serves them; `case_type`, `owner_id` and
 * `date_opened` are kept beside them for the v2 serializer and never leave v1.
 */
export function makeCase(opts: {
  caseId?: string;
  caseType?: string;
  ownerId: string;
  userId: string;
  properties: Record<string, any>;
  dateOpened?: string;
  xformIds?: string[];
  indices?: Record<string, any>;
}): Record<string, any> {
  const now = new Date().toISOString();
  const opened = opts.dateOpened ?? now;
  const caseType = opts.caseType ?? 'patient';
  const { case_name, external_id, ...custom } = opts.properties;
  return {
    case_id: opts.caseId ?? randomUUID(),
    case_type: caseType,
    date_opened: opened,
    date_modified: now,
    server_date_modified: now,
    server_date_opened: opened,
    closed: false,
    date_closed: null,
    owner_id: opts.ownerId,
    user_id: opts.userId,
    opened_by: opts.userId,
    closed_by: null,
    indices: opts.indices ?? {},
    xform_ids: opts.xformIds ?? [],
    properties: {
      ...custom,
      case_name: case_name ?? `${custom.first_name ?? ''} ${custom.last_name ?? ''}`.trim(),
      case_type: caseType,
      owner_id: opts.ownerId,
      external_id: external_id ?? null,
      date_opened: opened,
    },
  };
}

/** A stored form submission, in the Form API's shape. */
export function makeForm(opts: {
  id?: string;
  domain: string;
  appId: string | null;
  userId: string | null;
  username?: string | null;
  fields: Record<string, any>;
  receivedOn?: string;
  phone?: boolean;
}): Record<string, any> {
  const id = opts.id ?? randomUUID();
  const received = opts.receivedOn ?? new Date().toISOString();
  const meta = {
    instanceID: id,
    userID: opts.userId,
    username: opts.username ?? null,
    deviceID: opts.phone ? 'commcare_358001070684648' : null,
    timeStart: received,
    timeEnd: received,
    appVersion: opts.phone ? 'CommCare Android, version "2.57.1"(470000). App v12. CommCare Version 2.57. Build 470000' : null,
    commcare_version: opts.phone ? '2.57.1' : null,
    app_build_version: opts.phone ? 12 : null,
    location: null,
  };
  const form = {
    '#type': 'data',
    '@xmlns': PATIENT_XMLNS,
    '@name': 'Patient Registration',
    '@version': '12',
    '@uiVersion': '1',
    ...opts.fields,
  } as Record<string, any>;
  form.meta ??= { '@xmlns': 'http://openrosa.org/jr/xforms', ...meta };
  return {
    id,
    domain: opts.domain,
    app_id: opts.appId,
    build_id: opts.appId ? `${opts.appId}-build-12` : null,
    archived: false,
    attachments: { 'form.xml': { content_type: 'text/xml', length: 1024, url: `https://www.commcarehq.org/a/${opts.domain}/api/form_attachment/v1/${id}/form.xml` } },
    form,
    metadata: meta,
    initial_processing_complete: true,
    is_phone_submission: Boolean(opts.phone),
    problem: null,
    received_on: received,
    server_modified_on: received,
    edited_on: null,
    edited_by_user_id: null,
    indexed_on: received,
    submit_ip: '192.0.2.10',
    type: form['#type'],
    uiversion: form['@uiVersion'] ?? '',
    version: form['@version'] ?? '',
    resource_uri: '',
  };
}

/** A small clinic project: patients, a household, their forms, the people and places around them. */
export function seed(store: DataStore, config: SystemConfig): void {
  const domain = (config.domain as string) || DEFAULT_DOMAIN;
  const appId = (config.appId as string) || DEFAULT_APP_ID;
  const ownerA = 'owner-clinic-001';
  const ownerB = 'owner-clinic-002';
  const userId = 'user-fieldworker-01';

  const patients = [
    { case_id: 'case-0001', first_name: 'Jane', last_name: 'Doe', age: '28', dob: '1998-03-14', village: 'Ngelehun', owner: ownerA },
    { case_id: 'case-0002', first_name: 'John', last_name: 'Smith', age: '45', dob: '1981-07-02', village: 'Bombali', owner: ownerA },
    { case_id: 'case-0003', first_name: 'Amina', last_name: 'Kamara', age: '33', dob: '1993-11-20', village: 'Ngelehun', owner: ownerB },
    { case_id: 'case-0004', first_name: 'Ibrahim', last_name: 'Sesay', age: '9', dob: '2017-05-09', village: 'Makeni', owner: ownerB },
    { case_id: 'case-0005', first_name: 'Fatmata', last_name: 'Conteh', age: '52', dob: '1974-01-30', village: 'Bombali', owner: ownerA },
  ];
  patients.forEach((p, i) => {
    const c = makeCase({
      caseId: p.case_id,
      ownerId: p.owner,
      userId,
      dateOpened: ago((patients.length - i) * DAY),
      xformIds: i < 3 ? [`form-000${i + 1}`] : [],
      properties: {
        first_name: p.first_name,
        last_name: p.last_name,
        age: p.age,
        dob: p.dob,
        village: p.village,
        sex: i % 2 === 0 ? 'female' : 'male',
        external_id: `PAT-${String(i + 1).padStart(4, '0')}`,
      },
    });
    store.create('cases', c.case_id, c);
  });

  const child = makeCase({
    caseId: 'case-0006',
    caseType: 'child',
    ownerId: ownerA,
    userId,
    dateOpened: ago(DAY / 2),
    properties: { case_name: 'Baby Doe', dob: '2026-10-11', external_id: 'CHD-0001' },
    indices: { parent: { case_id: 'case-0001', case_type: 'patient', relationship: 'child' } },
  });
  store.create('cases', child.case_id, child);

  const forms = [
    { id: 'form-0001', name: 'Jane Doe', patient_age: '28', village: 'Ngelehun' },
    { id: 'form-0002', name: 'John Smith', patient_age: '45', village: 'Bombali' },
    { id: 'form-0003', name: 'Amina Kamara', patient_age: '33', village: 'Ngelehun' },
  ];
  forms.forEach((f, i) => {
    store.create('forms', f.id, makeForm({
      id: f.id,
      domain,
      appId,
      userId,
      username: 'fieldworker01',
      phone: true,
      receivedOn: ago((forms.length - i) * 3_600_000),
      fields: {
        patient_name: f.name,
        patient_age: f.patient_age,
        village: f.village,
        case: { '@case_id': `case-000${i + 1}`, '@user_id': userId, '@xmlns': 'http://commcarehq.org/case/transaction/v2', update: { age: f.patient_age, village: f.village } },
      },
    }));
  });

  for (const name of ['CHW', 'Supervisor']) store.create('mobile_roles', name, { name });
  for (const name of ['Admin', 'App Editor', 'Field Implementer', 'Read Only']) store.create('web_roles', name, { name });
  const users = [
    { id: 'user-fieldworker-01', username: 'fieldworker01', first_name: 'Field', last_name: 'Worker', phone: '23276000001', role: 'CHW', location: 'loc-001' },
    { id: 'user-clinic-02', username: 'clinic02', first_name: 'Clinic', last_name: 'Nurse', phone: null, role: 'Supervisor', location: 'loc-002' },
    { id: 'user-retired-03', username: 'retired03', first_name: 'Retired', last_name: 'Worker', phone: null, role: 'CHW', location: null, is_active: false },
  ];
  for (const u of users) {
    store.create('user', u.id, {
      id: u.id,
      username: `${u.username}@${domain}.commcarehq.org`,
      first_name: u.first_name,
      last_name: u.last_name,
      email: `${u.username}@example.org`,
      language: 'en',
      role: u.role,
      phone_numbers: u.phone ? [u.phone] : [],
      user_data: { cadre: u.role === 'CHW' ? 'community' : 'facility' },
      locations: u.location ? [u.location] : [],
      primary_location: u.location,
      is_active: u.is_active ?? true,
    });
  }
  const webUsers = [
    { id: 'web-admin-01', username: 'admin@example.com', first_name: 'Ada', last_name: 'Admin', role: 'Admin', location: '' },
    { id: 'web-manager-02', username: 'manager@example.com', first_name: 'Mohamed', last_name: 'Manager', role: 'Field Implementer', location: 'loc-002' },
  ];
  for (const u of webUsers) {
    store.create('web_user', u.id, {
      id: u.id,
      username: u.username,
      email: u.username,
      first_name: u.first_name,
      last_name: u.last_name,
      role: u.role,
      phone_numbers: [],
      primary_location_id: u.location,
      assigned_location_ids: u.location ? [u.location] : [],
      profile: '',
      user_data: {},
      tableau_role: null,
      tableau_groups: [],
      is_active_in_domain: true,
    });
  }

  const question = (value: string, label: string, type: string) => ({
    label, tag: 'input', value: `/data/${value}`, repeat: null, group: null, type, relevant: null, required: value === 'patient_name', comment: null, translations: { en: label },
  });
  const build = (version: number, days: number, released: boolean) => ({
    id: `${appId}-build-${version}`, built_on: ago(days * DAY), build_comment: released ? 'Village list updated' : null, is_released: released, version,
  });
  store.create('application', appId, {
    id: appId,
    name: 'Patient Registration App',
    version: 13,
    is_released: false,
    built_on: null,
    build_comment: null,
    built_from_app_id: null,
    modules: [
      {
        name: { en: 'Patients' },
        case_type: 'patient',
        case_properties: ['age', 'dob', 'first_name', 'last_name', 'name', 'sex', 'village'],
        unique_id: 'module-patients',
        forms: [
          {
            xmlns: PATIENT_XMLNS,
            name: { en: 'Patient Registration' },
            questions: [question('patient_name', 'Name', 'Text'), question('patient_age', 'Age', 'Int'), question('village', 'Village', 'Select')],
            unique_id: 'form-registration',
          },
        ],
      },
    ],
    versions: [build(12, 20, true), build(11, 45, false)],
    resource_uri: '',
  });

  // District > facility. One record serves Location API v1 and v2.
  const types = [
    { id: 1, name: 'District', code: 'district', parent_type: null },
    { id: 2, name: 'Facility', code: 'facility', parent_type: 1 },
  ];
  for (const t of types) {
    store.create('location_type', String(t.id), {
      id: t.id,
      domain,
      name: t.name,
      code: t.code,
      parent_type: t.parent_type,
      administrative: t.code === 'district',
      shares_cases: t.code === 'facility',
      view_descendants: t.code === 'district',
    });
  }
  const created = naive(ago(30 * DAY));
  const locations = [
    { id: 1, location_id: 'loc-002', name: 'Bo District', site_code: 'bo', type: 1, parent: '', lat: '7.9640000000', lon: '-11.7380000000', data: { population: '575478' } },
    { id: 2, location_id: 'loc-001', name: 'Ngelehun CHC', site_code: 'ngelehun', type: 2, parent: 'loc-002', lat: '8.1040000000', lon: '-11.5220000000', data: { facility_level: 'CHC' } },
    { id: 3, location_id: 'loc-003', name: 'Bo Government Hospital', site_code: 'bo_gh', type: 2, parent: 'loc-002', lat: null, lon: null, data: { facility_level: 'Hospital' } },
  ];
  for (const loc of locations) {
    store.create('location', loc.location_id, {
      id: loc.id,
      domain,
      location_id: loc.location_id,
      name: loc.name,
      site_code: loc.site_code,
      external_id: null,
      created_at: created,
      last_modified: created,
      latitude: loc.lat,
      longitude: loc.lon,
      location_data: loc.data,
      location_type_id: loc.type,
      parent_location_id: loc.parent,
    });
  }

  store.create('group', 'group-0001', {
    id: 'group-0001', domain, name: 'Ngelehun field team', case_sharing: true, reporting: true, metadata: {}, users: ['user-fieldworker-01', 'user-clinic-02'],
  });
  store.create('group', 'group-0002', {
    id: 'group-0002', domain, name: 'Bo supervisors', case_sharing: false, reporting: true, metadata: { region: 'South' }, users: ['user-clinic-02'],
  });

  store.create('lookup_table', FACILITY_TABLE_ID, {
    id: FACILITY_TABLE_ID,
    tag: 'facilities',
    is_global: true,
    fields: [{ field_name: 'code', properties: [] }, { field_name: 'name', properties: [] }],
    item_attributes: [],
  });
  [
    ['e8433b25e60c4e228b0c7a679af2847b', 'NGL', 'Ngelehun CHC'],
    ['a90f3c1d52b84e67b1c0d4e5f6a7b8c9', 'BGH', 'Bo Government Hospital'],
  ].forEach(([id, code, name], i) => {
    store.create('lookup_table_item', id, {
      id,
      data_type_id: FACILITY_TABLE_ID,
      fields: {
        code: { field_list: [{ field_value: code, properties: {} }] },
        name: { field_list: [{ field_value: name, properties: {} }] },
      },
      item_attributes: {},
      sort_key: i,
    });
  });

  const jobAt = ago(2 * 3_600_000);
  store.create('bulk_form_jobs', BULK_JOB_ID, {
    id: BULK_JOB_ID, domain, action: 'archive', status: 'complete', requested_by: 'admin@example.com', requested: 2, processed: 2, succeeded: 1,
    skipped: { not_found: ['form-9999'] }, created_at: jobAt, started_at: jobAt, completed_at: jobAt,
  });

  // Reports count the patient cases above, so a change to a case shows in them.
  store.create('reports', 'report-abc', {
    id: 'report-abc',
    title: 'Patients by village',
    filters: [{ type: 'dynamic_choice_list', datatype: 'string', slug: 'village' }],
    columns: [{ column_id: 'village', display: 'Village', type: 'field' }, { column_id: 'cases', display: 'Patients', type: 'field' }],
  });
  const indicator = (property: string, datatype: string) => ({
    type: 'expression', column_id: property, datatype, display_name: property, expression: { type: 'property_name', property_name: property },
  });
  store.create('data_sources', DATA_SOURCE_ID, {
    id: DATA_SOURCE_ID,
    display_name: 'Patients',
    configured_filter: { type: 'boolean_expression', operator: 'eq', expression: { type: 'property_name', property_name: 'type' }, property_value: 'patient' },
    configured_indicators: [indicator('village', 'string'), indicator('age', 'integer'), indicator('sex', 'string')],
  });
  const exports = [
    { id: 'export-patients', name: 'Patients', type: 'case', case_type: 'patient', xmlns: null },
    { id: 'export-registrations', name: 'Patient registrations', type: 'form', case_type: null, xmlns: PATIENT_XMLNS },
  ];
  for (const e of exports) store.create('exports', e.id, { ...e, export_format: 'csv', is_deidentified: false });

  const sms = (id: number, hours: number, caseId: string, phone: string, failed = false) => {
    const at = naive(ago(hours * 3_600_000)).replace('.000000', '');
    store.create('messaging_events', String(id), {
      id,
      content_type: 'sms',
      date: at,
      date_last_activity: at,
      case_id: caseId,
      domain,
      error: null,
      form: null,
      messages: [
        {
          message_id: id * 10, date: at, date_modified: at, type: 'sms', direction: 'outgoing', content: 'Your next clinic visit is tomorrow.',
          status: failed ? 'error' : 'sent', backend: 'MOBILE_BACKEND_TEST', phone_number: phone,
          ...(failed ? { error_message: 'Gateway error' } : {}),
        },
      ],
      recipient: { recipient_id: caseId, type: 'case', name: store.get('cases', caseId)?.properties.case_name ?? 'unknown' },
      source: { source_id: '17', type: 'conditional-alert', name: 'Visit reminder' },
      status: failed ? 'error' : 'completed',
    });
  };
  sms(501, 30, 'case-0001', '23276000101');
  sms(502, 6, 'case-0003', '23276000103', true);
  sms(503, 5, 'case-0005', '23276000105');

  ['login', 'maintenance', 'user'].forEach((type, i) => {
    store.create('device_logs', String(i + 1), {
      id: i + 1, xform_id: 'form-log-0001', i, msg: ['Login of fieldworker01', 'Purged 0 cases', 'User logged out'][i], type,
      date: naive(ago((9 - i) * 3_600_000)), server_date: naive(ago(3_600_000)), domain, device_id: 'commcare_358001070684648',
      android_version: '14', device_model: 'TECNO KI5k', app_version: 'CommCare Android, version "2.57.1"(470000)', username: 'fieldworker01', user_id: userId, resource_uri: '',
    });
  });
  [1, 2].forEach((d) => {
    for (const u of webUsers.slice(0, d)) {
      const day = ago(d * DAY).slice(0, 10);
      store.create('action_times', `${day}:${u.username}`, {
        user: u.username, user_id: u.id, local_date: day, UTC_start_time: `${day}T08:05:12`, UTC_end_time: `${day}T16:41:03`,
      });
    }
  });
  store.create('uploads', UPLOAD_ID, {
    id: UPLOAD_ID, state: 2, progress: { percent: 100 }, result: { match_count: 4, created_count: 1, num_chunks: 1, errors: [] },
  });
  // Custom inbound APIs are configured per project; this one turns a posted report into cases.
  store.create('inbound_apis', 'village-totals', { id: 'village-totals', case_type: 'village_total', list: 'data', external_id: 'village', case_name: 'village' });
}
