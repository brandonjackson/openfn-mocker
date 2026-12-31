import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenFn (Lightning) seed: one organisation's integrations. A project that
 * registers patients from a webhook into DHIS2, with a day of history behind
 * it (runs that worked, one that failed, one still going), a nightly
 * stock report, and a second project. Ids are UUIDs, as Lightning's are.
 */

export function nowIso(): string {
  return new Date().toISOString();
}
const ago = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
/** Lightning keeps most timestamps to the second. */
export const seconds = (iso: string): string => `${iso.slice(0, 19)}Z`;
const DAY = 24 * 60;

export const ID = {
  project: '33333333-3333-4333-8333-333333333333',
  projectSandbox: '35353535-3535-4535-8535-353535353535',
  user: '44444444-4444-4444-8444-444444444444',
  userEditor: '45454545-4545-4545-8545-454545454545',
  workflow: '55555555-5555-4555-8555-555555555555',
  workflowReport: '56565656-5656-4656-8656-565656565656',
  workflowSandbox: '57575757-5757-4757-8757-575757575757',
  jobFetch: '11111111-1111-4111-8111-111111111111',
  jobSync: '22222222-2222-4222-8222-222222222222',
  jobAlert: '23232323-2323-4323-8323-232323232323',
  jobReport: '24242424-2424-4424-8424-242424242424',
  jobSandbox: '25252525-2525-4525-8525-252525252525',
  trigger: '66666666-6666-4666-8666-666666666666',
  triggerCron: '67676767-6767-4767-8767-676767676767',
  triggerSandbox: '68686868-6868-4868-8868-686868686868',
  credential: '77777777-7777-4777-8777-777777777777',
  credentialSpare: '78787878-7878-4878-8878-787878787878',
  projectCredential: '79797979-7979-4979-8979-797979797979',
  collection: '88888888-8888-4888-8888-888888888888',
  workOrderOk: '99999999-9999-4999-8999-999999999991',
  workOrderFailed: '99999999-9999-4999-8999-999999999992',
  workOrderRunning: '99999999-9999-4999-8999-999999999993',
  workOrderReport: '99999999-9999-4999-8999-999999999994',
  runOk: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  runFailed: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  runRunning: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  runReport: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
} as const;

export const OWNER = 'aissatou.barry@example.org';
const EDITOR = 'joseph.kamau@example.org';

export function seed(store: DataStore, _config: SystemConfig): void {
  const put = (collection: string, rows: Array<Record<string, any>>): void => {
    for (const r of rows) store.create(collection, r.id, r);
  };

  put('users', [
    { id: ID.user, email: OWNER, first_name: 'Aissatou', last_name: 'Barry', role: 'superuser', inserted_at: ago(300 * DAY) },
    { id: ID.userEditor, email: EDITOR, first_name: 'Joseph', last_name: 'Kamau', role: 'user', inserted_at: ago(200 * DAY) },
  ]);

  const project = {
    allow_support_access: false, concurrency: null, scheduled_deletion: null, requires_mfa: false, retention_policy: 'retain_all',
    history_retention_period: null, dataclip_retention_period: null, color: null, env: 'main', parent_id: null,
  };
  put('projects', [
    {
      ...project, id: ID.project, name: 'health-data-pipeline', description: 'Registers patients in the national HMIS and reports stock every night.',
      members: [{ email: OWNER, role: 'owner' }, { email: EDITOR, role: 'editor' }], inserted_at: seconds(ago(120 * DAY)), updated_at: seconds(ago(9 * DAY)),
    },
    {
      ...project, id: ID.projectSandbox, name: 'sandbox', description: null, members: [{ email: EDITOR, role: 'owner' }],
      inserted_at: seconds(ago(30 * DAY)), updated_at: seconds(ago(30 * DAY)),
    },
  ]);

  const link = (id: string, credential_id: string): Record<string, any> =>
    ({ id, project_id: ID.project, credential_id, inserted_at: seconds(ago(119 * DAY)), updated_at: seconds(ago(119 * DAY)) });
  const credential = { external_id: null, user_id: ID.user, inserted_at: seconds(ago(119 * DAY)), updated_at: seconds(ago(40 * DAY)) };
  put('credentials', [
    { ...credential, id: ID.credential, name: 'DHIS2 production', schema: '@openfn/language-dhis2', project_credentials: [link(ID.projectCredential, ID.credential)] },
    { ...credential, id: ID.credentialSpare, name: 'Old SFTP server', schema: '@openfn/language-sftp', project_credentials: [] },
  ]);

  put('collections', [{ id: ID.collection, project_id: ID.project, name: 'facility-codes', inserted_at: ago(100 * DAY) }]);

  const job = (id: string, name: string, adaptor: string, body: string, project_credential_id: string | null = null): Record<string, any> =>
    ({ id, name, adaptor, body, project_credential_id, keychain_credential_id: null });
  const trigger = (id: string, type: string, enabled: boolean, cron_expression: string | null = null): Record<string, any> => ({
    id, comment: null, custom_path: null, cron_expression, cron_cursor_job_id: null, type, enabled,
    webhook_reply: type === 'webhook' ? 'before_start' : null, webhook_response_config: null,
  });
  const edge = (id: string, from: Record<string, string>, target_job_id: string, condition_type = 'always'): Record<string, any> => ({
    id, condition_type, condition_expression: null, condition_label: null, enabled: true, source_job_id: null, source_trigger_id: null, target_job_id, ...from,
  });
  const workflow = (id: string, project_id: string, name: string, days: number, graph: Record<string, any>): Record<string, any> => ({
    id, name, project_id, positions: null, concurrency: null, enable_job_logs: true, lock_version: 3, deleted_at: null,
    inserted_at: seconds(ago(days * DAY)), updated_at: seconds(ago((days / 4) * DAY)), ...graph,
  });
  put('workflows', [
    workflow(ID.workflow, ID.project, 'Register patients', 118, {
      triggers: [trigger(ID.trigger, 'webhook', true)],
      jobs: [
        job(ID.jobFetch, 'Fetch patients', '@openfn/language-http@latest', "get('/patients', { query: { since: $.cursor } });"),
        job(ID.jobSync, 'Sync to DHIS2', '@openfn/language-dhis2@latest', "create('tracker', state => ({ trackedEntities: state.data }));", ID.projectCredential),
        job(ID.jobAlert, 'Alert the data team', '@openfn/language-common@latest', "fn(state => {\n  console.log('Sync failed', state.errors);\n  return state;\n});"),
      ],
      edges: [
        edge('ec000000-0000-4000-8000-000000000001', { source_trigger_id: ID.trigger }, ID.jobFetch),
        edge('ec000000-0000-4000-8000-000000000002', { source_job_id: ID.jobFetch }, ID.jobSync, 'on_job_success'),
        edge('ec000000-0000-4000-8000-000000000003', { source_job_id: ID.jobSync }, ID.jobAlert, 'on_job_failure'),
      ],
    }),
    workflow(ID.workflowReport, ID.project, 'Nightly stock report', 60, {
      triggers: [trigger(ID.triggerCron, 'cron', true, '0 1 * * *')],
      jobs: [job(ID.jobReport, 'Report stock levels', '@openfn/language-dhis2@latest', "create('dataValueSets', $.data);", ID.projectCredential)],
      edges: [edge('ec000000-0000-4000-8000-000000000004', { source_trigger_id: ID.triggerCron }, ID.jobReport)],
    }),
    workflow(ID.workflowSandbox, ID.projectSandbox, 'Try things out', 30, {
      triggers: [trigger(ID.triggerSandbox, 'webhook', false)],
      jobs: [job(ID.jobSandbox, 'Say hello', '@openfn/language-common@latest', "fn(state => {\n  console.log('Hello');\n  return state;\n});")],
      edges: [edge('ec000000-0000-4000-8000-000000000005', { source_trigger_id: ID.triggerSandbox }, ID.jobSandbox)],
    }),
  ]);

  // One run for each work order: [work order, run, workflow, state, minutes ago, seconds taken, error]
  const history: Array<[string, string, string, string, number, number | null, string | null]> = [
    [ID.workOrderReport, ID.runReport, ID.workflowReport, 'success', 600, 12, null],
    [ID.workOrderOk, ID.runOk, ID.workflow, 'success', 180, 9, null],
    [ID.workOrderFailed, ID.runFailed, ID.workflow, 'failed', 45, 7, 'AdaptorError'],
    [ID.workOrderRunning, ID.runRunning, ID.workflow, 'started', 1, null, null],
  ];
  for (const [workOrder, run, of, state, minutes, took, error_type] of history) {
    const ended = took === null ? null : ago(minutes - took / 60);
    put('work_orders', [{
      id: workOrder, workflow_id: of, state: state === 'started' ? 'running' : state, last_activity: ended ?? ago(minutes), inserted_at: ago(minutes), updated_at: ended ?? ago(minutes),
    }]);
    put('runs', [{
      id: run, work_order_id: workOrder, workflow_id: of, state, started_at: ago(minutes - 0.02), finished_at: ended, priority: 'normal', error_type,
      inserted_at: ago(minutes), updated_at: ended ?? ago(minutes),
    }]);
  }

  // What the runs logged, as the Logs panel shows it: source, level, message.
  const lines = (run: string, job_id: string, minutes: number, logged: Array<[string, string, string]>): void => {
    const step_id = `5e${run.slice(2)}`;
    put('log_lines', logged.map(([source, level, message], i) => ({
      id: `10${String(i).padStart(6, '0')}${run.slice(8)}`, run_id: run, job_id, step_id: source === 'RTE' ? null : step_id, source, level, message, timestamp: ago(minutes - i / 60),
    })));
  };
  lines(ID.runReport, ID.jobReport, 600, [['RTE', 'info', 'Starting operation 1'], ['ADA', 'info', 'Posted 42 data values'], ['RTE', 'success', 'Run complete in 12s']]);
  lines(ID.runOk, ID.jobSync, 180, [['RTE', 'info', 'Starting operation 1'], ['ADA', 'info', 'Created 3 tracked entities'], ['RTE', 'success', 'Run complete in 9s']]);
  lines(ID.runFailed, ID.jobSync, 45, [
    ['RTE', 'info', 'Starting operation 1'],
    ['JOB', 'warn', 'Patient 1043 has no facility code'],
    ['ADA', 'error', 'E1083: User is not authorized to write to org unit'],
    ['RTE', 'error', 'Run failed with AdaptorError'],
  ]);
  lines(ID.runRunning, ID.jobFetch, 1, [['RTE', 'info', 'Starting operation 1']]);
}
