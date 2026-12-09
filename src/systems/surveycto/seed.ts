import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * SurveyCTO seed. A couple of wide-JSON form submissions so fetchSubmissions
 * returns data on first boot, plus one server dataset with three rows so
 * list('datasets') and the dataset-record reads are non-empty, and the form
 * ids, groups and team ids the v2 lists return. Submission keys use
 * SurveyCTO's `uuid:` KEY style.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const submissions = [
    {
      KEY: 'uuid:seed01',
      field_name: 'Ada',
      age: '36',
      CompletionDate: 'Jan 05, 2024 09:12:00 AM',
      SubmissionDate: nowIso(),
    },
    {
      KEY: 'uuid:seed02',
      field_name: 'Grace',
      age: '41',
      CompletionDate: 'Jan 06, 2024 02:44:00 PM',
      SubmissionDate: nowIso(),
    },
  ];
  for (const s of submissions) store.create('submissions', s.KEY, s);

  const datasets = [
    {
      id: 'demographics',
      title: 'Demographics',
      // One of CASES | ENUMERATORS | DATA (DatasetDiscriminator), required on
      // every dataset per the vendor's DatasetInput schema.
      discriminator: 'DATA',
      groupId: 1,
      allowOfflineUpdates: false,
      uniqueRecordField: 'id',
      fieldNames: 'id,name,age,village',
      status: 'READY',
      version: 1,
      createdOn: '2025-05-21T10:46:56Z',
      modifiedOn: '2025-05-21T10:46:56Z',
    },
  ];
  for (const d of datasets) store.create('datasets', d.id, d);

  // Rows of the demographics dataset. Every value is a string, as SurveyCTO
  // stores dataset fields as text.
  const records = [
    { id: 'P001', name: 'Ada', age: '36', village: 'Kisumu' },
    { id: 'P002', name: 'Grace', age: '41', village: 'Nakuru' },
    { id: 'P003', name: 'Wanjiru', age: '29', village: 'Eldoret' },
  ];
  records.forEach((values, i) =>
    store.create('records', `demographics/${values.id}`, {
      datasetId: 'demographics',
      recordId: values.id,
      values,
      modifiedAt: `2025-05-26T20:3${i}:55.102Z`,
    }),
  );

  // Deployed forms: `my_form` is the one the submissions above belong to.
  for (const id of ['my_form', 'household_survey', 'follow_up']) store.create('forms', id, { id });

  const groups = [
    { id: 1, title: 'Main', parentGroupId: 1, createdOn: '2025-02-25T15:38:53Z' },
    { id: 2, title: 'Baseline', parentGroupId: 1, createdOn: '2025-02-25T15:38:58Z' },
    { id: 3, title: 'Follow-up', parentGroupId: 1, createdOn: '2025-02-25T15:39:03Z' },
  ];
  for (const g of groups) store.create('groups', String(g.id), g);

  for (const id of ['field-team-a', 'field-team-b']) store.create('teams', id, { id });
}
