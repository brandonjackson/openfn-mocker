import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { examplePng } from '../shared/attachments.js';
import type { Row } from './odata.js';

/** The id of the user the credential logs in as; the mock attributes writes to them. */
export const ACTOR_ID = 5;

/**
 * A resource as Central's REST serializer sends it (`Frame.forApi()`): every
 * readable field, null included. A never-edited form has `updatedAt: null`, not
 * no `updatedAt`; Central's own tests assert the keys are there
 * (test/integration/assertions.js). `fields` names what the record may lack.
 */
export function frame(record: Row, ...fields: string[]): Row {
  return { ...Object.fromEntries(fields.map((f) => [f, null])), ...Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined)) };
}

/** The public face of a user, app user or link: what other resources embed. */
export function actor(store: DataStore, id: number): Row {
  const { type, displayName, createdAt, updatedAt } = store.get('actors', String(id)) ?? { type: 'user', displayName: 'unknown', createdAt: nowIso() };
  return frame({ id, type, displayName, createdAt, updatedAt }, 'updatedAt', 'deletedAt');
}

/**
 * ODK Central seed (Open Data Kit — a data-collection Digital Public Good). One
 * project with three forms and a few OData-style submissions, matching what the
 * OpenFn odk adaptor reads (getForms, getSubmissions), and two Entity lists: the
 * `patients` a follow-up form reads and writes, and the `households` a survey
 * registers. Submissions carry the
 * ODK `__id`, `meta.instanceID` and `__system` metadata alongside the survey
 * fields, so a response looks like real ODK Central OData output.
 *
 * One submission (`uuid:sub-0001`) also carries a media attachment (a photo), so
 * a workflow can list and download submission attachments — the real ODK Central
 * endpoints `.../submissions/{id}/attachments[/{filename}]`. The bytes reuse the
 * shared dummy PNG (see src/systems/shared/attachments.ts).
 */

export function nowIso(): string {
  return new Date().toISOString();
}

/** ODK form/submission hashes are 32-char lowercase-hex MD5 digests. */
export function md5Hex(seed: string): string {
  // Deterministic pseudo-MD5 so reseeds are stable and the value looks real; it
  // is not a real digest (the mock never hashes the XForm), just a 32-hex id.
  let h = 0;
  let out = '';
  for (let i = 0; out.length < 32; i++) {
    h = (h * 31 + seed.charCodeAt(i % seed.length) + i) >>> 0;
    out += (h % 16).toString(16);
  }
  return out.slice(0, 32);
}

/**
 * Build the `__system` metadata block ODK Central attaches to every OData
 * submission row. `submitterId`/`submissionDate`/`updatedAt`/`reviewState` are
 * spec-confirmed (the OData `$filter` field table); `submitterName`, `deviceId`,
 * `attachmentsPresent`, `attachmentsExpected`, `edits`, `status` and
 * `formVersion` are the further fields live Central emits.
 */
export function odkSystem(opts: {
  submissionDate: string;
  submitterId?: string;
  submitterName?: string;
  deviceId?: string | null;
  formVersion?: string;
  attachmentsPresent?: number;
  attachmentsExpected?: number;
}): Record<string, any> {
  return {
    submissionDate: opts.submissionDate,
    updatedAt: null,
    submitterId: opts.submitterId ?? '5',
    submitterName: opts.submitterName ?? 'fieldworker',
    attachmentsPresent: opts.attachmentsPresent ?? 0,
    attachmentsExpected: opts.attachmentsExpected ?? 0,
    status: null,
    reviewState: null,
    deletedAt: null,
    deviceId: opts.deviceId ?? 'collect:mock',
    edits: 0,
    formVersion: opts.formVersion ?? '1',
  };
}

/** The fields of each form, as GET .../fields lists them. */
const FIELDS: Record<string, [name: string, type: string][]> = {
  'household-survey': [['head_name', 'string'], ['household_size', 'int'], ['district', 'string'], ['water_source', 'string'], ['photo', 'binary']],
  'clinic-visit': [['patient_name', 'string'], ['visit_reason', 'string'], ['facility', 'string']],
  'patient-follow-up': [['patient', 'string'], ['visit_date', 'date'], ['temperature', 'decimal'], ['status', 'string']],
};

export function seed(store: DataStore, _config: SystemConfig): void {
  const created = '2023-01-10T09:00:00.000Z';
  store.create('projects', '1', {
    id: 1,
    name: 'Sierra Leone Health Survey',
    description: 'Household and clinic data collection across Bo and Kenema districts.',
    archived: false,
    keyId: null,
    createdAt: created,
    updatedAt: null,
  });

  // Everyone who can act: web users (with an email) and a project's app users.
  const actors: Row[] = [
    { id: 1, type: 'user', displayName: 'Central Admin', email: 'admin@example.org' },
    { id: ACTOR_ID, type: 'user', displayName: 'fieldworker', email: 'fieldworker@example.org' },
    { id: 11, type: 'field_key', displayName: 'CHW - Bo 01', projectId: 1, token: 'mockQVA7zR2nLw9sYk4XeTq8UoHb3JcF6mDi1GpN5vKyBtMxSaWrCdEfZgPlOhIu' },
    { id: 12, type: 'field_key', displayName: 'CHW - Kenema 01', projectId: 1, token: 'mockT4hWc8RjPq2ZxNv6LbYs9KdGf3MaEo7UiVn1XrCtBySzHwJkQmDpFgAeOl5' },
  ];
  for (const a of actors) store.create('actors', String(a.id), { createdAt: created, updatedAt: null, ...a });
  // Role 5 is Project Manager, 2 App User.
  store.create('assignments', '1/5/5', { projectId: 1, actorId: ACTOR_ID, roleId: 5 });

  const forms = [
    { xmlFormId: 'household-survey', name: 'Household Survey', version: '1' },
    { xmlFormId: 'clinic-visit', name: 'Clinic Visit', version: '2' },
    { xmlFormId: 'patient-follow-up', name: 'Patient Follow-up', version: '1' },
  ];
  for (const f of forms) {
    store.create('forms', `1/${f.xmlFormId}`, {
      projectId: 1,
      ...f,
      state: 'open',
      keyId: null,
      // `hash` is a required MD5 string in ODK; a published form always has one.
      hash: md5Hex(`${f.xmlFormId}@${f.version}`),
      enketoId: md5Hex(`enketo-${f.xmlFormId}`).slice(0, 12),
      createdAt: '2023-01-11T10:00:00.000Z',
      updatedAt: null,
      publishedAt: '2023-01-11T10:05:00.000Z',
    });
    const fields = [['meta', 'structure'], ['instanceID', 'string'], ...FIELDS[f.xmlFormId]];
    store.create('fields', `1/${f.xmlFormId}`, {
      list: fields.map(([name, type]) => ({
        path: name === 'instanceID' ? '/meta/instanceID' : `/${name}`, name, type,
        binary: type === 'binary' ? true : null, selectMultiple: null,
      })),
    });
  }

  // Central builds each row from the form's own field list and starts every
  // field at null (lib/data/odata.js generateDataFrame, gh#206), so a field the
  // respondent left empty comes back as `null`, never missing: sub-0002 took no
  // photo, so its `photo` is null.
  const submissions = [
    { form: 'household-survey', __id: 'uuid:sub-0001', head_name: 'Jane Doe', household_size: 4, district: 'Bo', water_source: 'borehole', photo: 'example.png' },
    { form: 'household-survey', __id: 'uuid:sub-0002', head_name: 'Amina Kamara', household_size: 6, district: 'Kenema', water_source: 'well', photo: null },
    { form: 'clinic-visit', __id: 'uuid:sub-0003', patient_name: 'John Smith', visit_reason: 'antenatal', facility: 'Ngelehun CHC' },
    { form: 'patient-follow-up', __id: 'uuid:sub-0004', patient: 'a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d01', visit_date: '2023-02-03', temperature: 38.4, status: 'ill' },
  ];
  submissions.forEach((s, i) => {
    const { form, __id, ...fields } = s;
    // sub-0001 carries one media attachment (its `photo` field names the file).
    const attachmentCount = __id === 'uuid:sub-0001' ? 1 : 0;
    store.create('submissions', __id, {
      __id,
      // Every OData row carries meta.instanceID (== the row id).
      meta: { instanceID: __id },
      __system: odkSystem({
        submissionDate: `2023-02-0${i + 1}T08:30:00.000Z`,
        formVersion: form === 'clinic-visit' ? '2' : '1',
        attachmentsPresent: attachmentCount,
        attachmentsExpected: attachmentCount,
      }),
      _formId: form,
      _userAgent: 'org.odk.collect.android/v2023.1.2',
      ...fields,
    });
  });

  // Media attachments, keyed by `<instanceId>/<filename>`, served by
  // GET .../submissions/:instanceId/attachments[/:filename]. Reuses the shared
  // dummy PNG so the download returns real image bytes.
  store.create('attachments', 'uuid:sub-0001/example.png', {
    instanceId: 'uuid:sub-0001',
    name: examplePng.filename,
    mimeType: examplePng.mimeType,
    base64: examplePng.base64,
  });

  const followUp = [{ xmlFormId: 'patient-follow-up', name: 'Patient Follow-up' }];
  const survey = [{ xmlFormId: 'household-survey', name: 'Household Survey' }];
  const datasets = [
    { name: 'patients', properties: ['name', 'age', 'facility', 'status', 'referral_facility'], linkedForms: followUp, sourceForms: followUp },
    { name: 'households', properties: ['head_name', 'village', 'members'], linkedForms: [], sourceForms: survey },
  ];
  for (const d of datasets) {
    store.create('datasets', `1/${d.name}`, {
      ...d, projectId: 1, createdAt: created, approvalRequired: false, ownerOnly: false,
      properties: d.properties.map((name) => ({ name, publishedAt: created, forms: d.sourceForms })),
    });
  }

  // Entities keep every version; the last is current. Musu's record was revised once.
  const entity = (dataset: string, uuid: string, label: string, day: number, ...states: Row[]) => {
    const at = (i: number) => `2023-01-${day + i}T09:00:00.000Z`;
    let data: Row = {};
    store.create('entities', uuid, {
      uuid, dataset, projectId: 1, creatorId: ACTOR_ID, conflict: null, deletedAt: null,
      createdAt: at(0), updatedAt: states.length > 1 ? at(states.length - 1) : null,
      versions: states.map((change, i) => {
        data = { ...data, ...change };
        return {
          label, data, dataReceived: i ? change : { ...change, label }, version: i + 1, baseVersion: i || null,
          creatorId: ACTOR_ID, userAgent: 'org.odk.collect.android/v2023.1.2', createdAt: at(i), source: {},
        };
      }),
    });
  };
  entity('patients', 'a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d01', 'Musu Koroma (34)', 12,
    { name: 'Musu Koroma', age: '34', facility: 'Ngelehun CHC', status: 'enrolled' }, { status: 'ill' });
  entity('patients', 'a1f3c1de-0b52-4c7e-9d3a-5f0e6b7c8d02', 'Abu Sesay (7)', 14,
    { name: 'Abu Sesay', age: '7', facility: 'Kenema Hospital', status: 'enrolled' });
  entity('households', 'b2e4d2ef-1c63-4d8f-8e4b-6a1f7c8d9e01', 'Jane Doe (Tikonko)', 13,
    { head_name: 'Jane Doe', village: 'Tikonko', members: '4' });
}
