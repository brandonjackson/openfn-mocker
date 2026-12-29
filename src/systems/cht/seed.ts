import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { Couch, rev, type Doc } from './couch.js';

/**
 * CHT seed: one community health worker's area in the default hierarchy
 * (district -> health center -> clinic, i.e. household -> person), her reports
 * and monthly targets, the app settings those rely on, and two installed forms.
 * Everything is a CouchDB document, so the REST API, the views, `_changes` and
 * the exports all read the same data. Login accounts are the separate `_users`
 * database, the store's `users` collection.
 */

export { rev };
export const VERSION = '5.3.0';

const DAY = 86_400_000;
const REPORTED = 1710000000000; // 2024-03-09

/** The XForm of a form, as `cht-conf` uploads it: an `xml` attachment. */
const xform = (id: string, title: string, fields: string[]) => `<?xml version="1.0"?>
<h:html xmlns="http://www.w3.org/2002/xforms" xmlns:h="http://www.w3.org/1999/xhtml">
  <h:head>
    <h:title>${title}</h:title>
    <model>
      <instance>
        <${id} id="${id}" version="2024-01-15 09-00">
${fields.map((f) => `          <${f}/>`).join('\n')}
        </${id}>
      </instance>
    </model>
  </h:head>
  <h:body/>
</h:html>
`;

export function seed(store: DataStore, _config: SystemConfig): void {
  const couch = new Couch(store);
  const district = { _id: 'district-bo' };
  const center = { _id: 'hc-ngelehun', parent: district };
  const clinic = { _id: 'clinic-0001', parent: center };
  const chw = { _id: 'person-chw-0001', parent: clinic };

  const docs: Doc[] = [
    { _id: 'district-bo', type: 'district_hospital', name: 'Bo District', reported_date: REPORTED - 90 * DAY },
    {
      _id: 'hc-ngelehun', type: 'health_center', name: 'Ngelehun CHC', place_id: '10010', parent: district, contact: chw,
      reported_date: REPORTED - 80 * DAY, dhis: { orgUnit: 'DiszpKrYNg8' },
    },
    { _id: 'clinic-0001', type: 'clinic', name: 'Ngelehun Clinic A', place_id: '20017', parent: center, contact: chw, reported_date: REPORTED - 70 * DAY },
    {
      _id: 'person-chw-0001', type: 'person', name: 'Aminata Kamara', role: 'chw', sex: 'female', phone: '+23276000001', parent: clinic,
      reported_date: REPORTED - 70 * DAY,
    },
    {
      _id: 'person-patient-0001', type: 'person', name: 'Jane Doe', sex: 'female', date_of_birth: '1990-04-12', phone: '+23276000002', patient_id: '55121',
      parent: clinic, reported_date: REPORTED - 60 * DAY,
    },
    {
      _id: 'report-anc-0001', type: 'data_record', form: 'pregnancy', content_type: 'xml', reported_date: REPORTED, from: '+23276000001', contact: chw,
      fields: { patient_id: 'person-patient-0001', patient_name: 'Jane Doe', lmp_date: '2024-01-01', edd: '2024-10-08' },
      tasks: [
        {
          type: 'anc_reminder', state: 'pending', state_history: [{ state: 'pending', timestamp: new Date(REPORTED).toISOString() }],
          messages: [{ to: '+23276000001', message: 'Jane Doe is due for an antenatal visit this week.', uuid: '4d1b7e0a-93f4-4a55-8a53-6c1a53d40a10' }],
        },
      ],
    },
    {
      _id: 'report-delivery-0001', type: 'data_record', form: 'delivery', content_type: 'xml', reported_date: REPORTED + 30 * DAY, from: '+23276000001', contact: chw,
      fields: { patient_id: 'person-patient-0001', patient_name: 'Jane Doe', delivery_date: '2024-04-07', babies_alive: 1 },
    },
    ...['2024-03', '2024-04'].map((period, i) => ({
      _id: `target~${period}~person-chw-0001~org.couchdb.user:aminata`, type: 'target', user: 'org.couchdb.user:aminata', owner: 'person-chw-0001',
      reporting_period: period, updated_date: REPORTED + (20 + i * 30) * DAY,
      targets: [
        { id: 'births-this-month', value: { pass: i, total: i } },
        { id: 'pregnancy-registrations-this-month', value: { pass: 1 - i, total: 1 - i } },
      ],
    })),
    { _id: 'form:pregnancy', type: 'form', internalId: 'pregnancy', title: 'Pregnancy registration', context: { person: true, place: false } },
    { _id: 'form:delivery', type: 'form', internalId: 'delivery', title: 'Delivery', context: { person: true, place: false } },
    {
      _id: '_design/medic', language: 'javascript', views: {},
      build_info: { namespace: 'medic', application: 'medic', version: VERSION, base_version: VERSION, time: '2026-11-18T10:00:00.000Z', author: 'medic-ci' },
    },
    {
      _id: 'settings',
      settings: {
        locale: 'en',
        locales: [{ code: 'en', name: 'English' }],
        app_url: 'https://cht.example.org',
        contact_types: [
          { id: 'district_hospital', name_key: 'contact.type.district_hospital' },
          { id: 'health_center', name_key: 'contact.type.health_center', parents: ['district_hospital'] },
          { id: 'clinic', name_key: 'contact.type.clinic', parents: ['health_center'] },
          { id: 'person', name_key: 'contact.type.person', parents: ['district_hospital', 'health_center', 'clinic'], person: true },
        ],
        roles: {
          chw: { name: 'CHW', offline: true },
          chw_supervisor: { name: 'CHW Supervisor', offline: true },
          district_admin: { name: 'District Admin' },
          program_officer: { name: 'Program Officer' },
        },
        permissions: {
          can_edit: ['program_officer', 'chw_supervisor', 'chw'],
          can_export_all: ['program_officer'],
          can_have_multiple_places: ['chw_supervisor'],
          can_view_contacts: ['program_officer', 'chw_supervisor', 'chw'],
        },
        token_login: { enabled: true, message: 'Tap the link to log in to the CHT app.' },
        // An SMS form: what POST /api/v2/records takes.
        forms: {
          P: {
            meta: { code: 'P', label: { en: 'Pregnancy registration' } },
            fields: {
              patient_id: { type: 'string', required: true, position: 0, length: [5, 13], labels: { short: { en: 'Patient ID' } } },
              lmp: { type: 'integer', required: true, position: 1, range: [0, 42], labels: { short: { en: 'Weeks since LMP' } } },
            },
          },
        },
        dhis_data_sets: [{ id: 'VMuFODsyWaO', label: 'CHW monthly activity' }],
        tasks: {
          targets: {
            enabled: true,
            items: [
              { id: 'births-this-month', type: 'count', goal: -1, dhis: { dataSet: 'VMuFODsyWaO', dataElement: 'kB0ZBFisE0e' } },
              { id: 'pregnancy-registrations-this-month', type: 'count', goal: 5, dhis: { dataSet: 'VMuFODsyWaO', dataElement: 'fbfJHSPpUQD' } },
            ],
          },
        },
      },
    },
  ];
  for (const doc of docs) couch.put(doc);
  for (const [form, title, fields] of [
    ['pregnancy', 'Pregnancy registration', ['patient_id', 'patient_name', 'lmp_date', 'edd']],
    ['delivery', 'Delivery', ['patient_id', 'patient_name', 'delivery_date', 'babies_alive']],
  ] as const) {
    couch.attach(`form:${form}`, 'xml', 'text/xml', Buffer.from(xform(form, title, [...fields])), couch.get(`form:${form}`)._rev);
  }

  // Accounts. The administrator the credential logs in as is CouchDB's own, so not listed here.
  const _id = 'org.couchdb.user:aminata';
  const shared = { name: 'aminata', roles: ['chw'], facility_id: ['hc-ngelehun'], contact_id: 'person-chw-0001' };
  store.create('users', _id, { _id, _rev: rev(1, 'aminata'), type: 'user', known: true, ...shared });
  couch.put({ _id, type: 'user-settings', ...shared, fullname: 'Aminata Kamara', phone: '+23276000001', known: true });
}
