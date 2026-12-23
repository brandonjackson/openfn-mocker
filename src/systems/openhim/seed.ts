import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenHIM seed (health-information-mediator Digital Public Good). Seeds a couple
 * of each OpenHIM Core API resource a job reads or creates: channels and their
 * change history, clients, roles, contact groups, mediators, tasks,
 * transactions and audits. OpenHIM records are Mongo documents
 * keyed by a 24-hex `_id`.
 */

/** A stable, Mongo-style 24-char hex id. */
export function oid(seed: string): string {
  let hex = '';
  for (let i = 0; i < seed.length && hex.length < 24; i++) {
    hex += seed.charCodeAt(i).toString(16);
  }
  return (hex + '000000000000000000000000').slice(0, 24);
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const channels = [
    {
      _id: oid('chan-chw'), name: 'CHW Encounters', urlPattern: '^/chw/.*$', methods: ['POST'], type: 'http', status: 'enabled', allow: ['chw'],
      routes: [{ name: 'CHW Mediator', type: 'http', status: 'enabled', secured: false, host: 'chw-mediator', port: 3000, primary: true }],
    },
    {
      _id: oid('chan-dhis2'), name: 'DHIS2 Reporting', urlPattern: '^/dhis2/.*$', methods: ['GET', 'POST'], type: 'http', status: 'enabled', allow: ['reporter'],
      routes: [{ name: 'DHIS2', type: 'http', status: 'enabled', secured: true, host: 'dhis2.example.org', port: 443, primary: true }],
    },
    {
      _id: oid('chan-legacy'), name: 'Legacy Lab Feed', urlPattern: '^/lab/.*$', methods: ['POST'], type: 'http', status: 'disabled', allow: ['lab'],
      routes: [{ name: 'Old LIS', type: 'http', status: 'disabled', secured: false, host: 'lis.internal', port: 8080, primary: true }],
    },
    {
      _id: oid('chan-sync'), name: 'Nightly Facility Sync', urlPattern: '^/facility-sync$', type: 'polling', pollingSchedule: '0 2 * * *', status: 'enabled', allow: ['admin'],
      routes: [{ name: 'Facility Sync Mediator', type: 'http', status: 'enabled', secured: false, host: 'facility-mediator', port: 3010, path: '/sync', primary: true }],
      alerts: [{ condition: 'status', status: '5xx', failureRate: 10, groups: [oid('grp-ops')], users: [] }],
    },
  ];
  for (const c of channels) store.create('channels', c._id, c);

  const clients = [
    { _id: oid('client-chw'), clientID: 'chw', name: 'CHW Mobile App', clientDomain: 'chw.example.org', roles: ['chw'], organization: 'MoHS' },
    { _id: oid('client-rep'), clientID: 'reporter', name: 'Facility Reporter', roles: ['reporter'], organization: 'MoHS' },
    { _id: oid('client-old'), clientID: 'pilot-app', name: 'Retired Pilot App', roles: ['lab'], organization: 'MoHS' },
  ];
  for (const c of clients) store.create('clients', c._id, c);

  const tasks = [
    {
      _id: oid('task-1'),
      status: 'Completed',
      transactions: [
        { tid: oid('txn-1'), tstatus: 'Completed' },
        { tid: oid('txn-2'), tstatus: 'Completed' },
      ],
      remainingTransactions: 0,
      totalTransactions: 2,
      batchSize: 1,
      user: 'root@openhim.org',
      created: '2024-03-01T10:00:00.000Z',
      completedDate: '2024-03-01T10:00:04.000Z',
    },
    {
      _id: oid('task-2'),
      status: 'Paused',
      transactions: [{ tid: oid('txn-2'), tstatus: 'Queued' }],
      remainingTransactions: 1,
      totalTransactions: 1,
      batchSize: 1,
      user: 'root@openhim.org',
      created: '2024-03-04T09:00:00.000Z',
    },
  ];
  for (const t of tasks) store.create('tasks', t._id, t);

  const transactions = [
    {
      _id: oid('txn-1'),
      clientID: oid('client-chw'),
      channelID: oid('chan-chw'),
      status: 'Successful',
      request: { path: '/chw/encounter', method: 'POST', timestamp: '2024-03-01T10:05:00.000Z' },
      response: { status: 201, timestamp: '2024-03-01T10:05:01.000Z' },
    },
    {
      _id: oid('txn-2'),
      clientID: oid('client-rep'),
      channelID: oid('chan-dhis2'),
      status: 'Successful',
      request: { path: '/dhis2/api/dataValueSets', method: 'POST', timestamp: '2024-03-02T08:00:00.000Z' },
      response: { status: 200, timestamp: '2024-03-02T08:00:02.000Z' },
    },
    {
      _id: oid('txn-3'),
      clientID: oid('client-rep'),
      channelID: oid('chan-dhis2'),
      status: 'Failed',
      request: {
        path: '/dhis2/api/dataValueSets',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"dataSet":"BfMAe6Itzgt","period":"202402","orgUnit":"DiszpKrYNg8","dataValues":[]}',
        timestamp: '2024-03-02T09:30:00.000Z',
      },
      response: { status: 503, headers: { 'content-type': 'text/plain' }, body: 'Service Unavailable', timestamp: '2024-03-02T09:30:10.000Z' },
      canRerun: true,
    },
    {
      _id: oid('txn-test'),
      clientID: oid('client-chw'),
      channelID: oid('chan-chw'),
      status: 'Completed',
      request: { path: '/chw/encounter', method: 'POST', body: '{"patient":"TEST"}', timestamp: '2024-02-28T16:00:00.000Z' },
      response: { status: 400, timestamp: '2024-02-28T16:00:00.500Z' },
      properties: { test: 'true' },
    },
  ];
  for (const t of transactions) store.create('transactions', t._id, t);

  // Change history of the DHIS2 channel (core's patch-history plugin).
  const channelAudits = [
    {
      _id: oid('chaud-1'),
      ref: oid('chan-dhis2'),
      ops: [{ op: 'add', path: '/name', value: 'DHIS2 Reporting' }, { op: 'add', path: '/methods', value: ['GET', 'POST'] }],
      date: '2024-01-10T08:00:00.000Z',
      updatedBy: { name: 'Super User' },
    },
    {
      _id: oid('chaud-2'),
      ref: oid('chan-dhis2'),
      ops: [{ op: 'replace', path: '/routes/0/host', value: 'dhis2.example.org' }],
      date: '2024-02-14T11:20:00.000Z',
      updatedBy: { name: 'Super User' },
    },
  ];
  for (const a of channelAudits) store.create('channelAudits', a._id, a);

  // Roles are keyed by name. The first three exist on every new server.
  const roles = [
    {
      _id: oid('role-admin'),
      name: 'admin',
      permissions: { 'channel-view-all': true, 'channel-manage-all': true, 'client-view-all': true, 'client-manage-all': true, 'transaction-view-all': true, 'transaction-rerun-all': true, 'user-view': true, 'user-manage': true, 'user-role-view': true, 'user-role-manage': true, 'audit-trail-view': true, 'mediator-view-all': true, 'mediator-manage-all': true, 'import-export': true },
    },
    { _id: oid('role-mngr'), name: 'manager', permissions: { 'channel-view-all': true, 'channel-manage-all': true, 'client-view-all': true, 'client-manage-all': true, 'transaction-view-all': true, 'transaction-rerun-all': true } },
    { _id: oid('role-oper'), name: 'operator', permissions: { 'channel-view-all': true, 'transaction-view-all': true, 'transaction-rerun-all': true } },
    { _id: oid('role-pilt'), name: 'pilot-viewer', permissions: { 'channel-view-specified': [oid('chan-legacy')], 'transaction-view-specified': [oid('chan-legacy')] } },
  ];
  for (const r of roles) store.create('roles', r.name, r);

  const contactGroups = [
    {
      _id: oid('grp-ops'),
      group: 'Integration Support',
      users: [
        { user: 'support@example.org', method: 'email', maxAlerts: '1 per hour' },
        { user: '23276000001', method: 'sms', maxAlerts: '1 per day' },
      ],
    },
    { _id: oid('grp-pilot'), group: 'Lab Pilot', users: [{ user: 'lab-pilot@example.org', method: 'email', maxAlerts: 'no max' }] },
  ];
  for (const g of contactGroups) store.create('contactGroups', g._id, g);

  // Mediators are keyed by URN.
  const mediators = [
    {
      _id: oid('med-chw'),
      urn: 'urn:mediator:chw-encounters',
      version: '1.2.0',
      name: 'CHW Encounter Mediator',
      description: 'Turns CHW app encounters into FHIR bundles',
      endpoints: [{ name: 'CHW Mediator', host: 'chw-mediator', port: 3000, path: '/encounters', type: 'http', primary: true }],
      defaultChannelConfig: [
        { name: 'CHW Referrals', urlPattern: '^/referrals$', type: 'http', methods: ['POST'], allow: ['chw'], routes: [{ name: 'CHW Mediator', host: 'chw-mediator', port: 3000, path: '/referrals', type: 'http', primary: true }] },
      ],
      configDefs: [
        { param: 'fhirServerUrl', displayName: 'FHIR server URL', type: 'string' },
        { param: 'batchSize', displayName: 'Encounters per bundle', type: 'number' },
      ],
      config: { fhirServerUrl: 'http://hapi-fhir:8080/fhir', batchSize: 20 },
      _configModifiedTS: '2024-01-10T08:00:00.000Z',
      _uptime: 86400,
      _lastHeartbeat: '2024-03-04T09:00:00.000Z',
    },
    {
      _id: oid('med-lab'),
      urn: 'urn:mediator:legacy-lab',
      version: '0.3.1',
      name: 'Legacy Lab Mediator',
      endpoints: [{ name: 'Legacy Lab', host: 'lab-mediator', port: 3005, type: 'http', primary: true }],
      configDefs: [],
      config: {},
    },
  ];
  for (const m of mediators) store.create('mediators', m.urn, m);

  store.create('users', oid('user-root'), {
    _id: oid('user-root'), firstname: 'Super', surname: 'User', email: 'root@openhim.org', provider: 'token', groups: ['admin'],
  });

  // ATNA audit records: who touched which patient's record, and when.
  const audit = (n: number, eventDateTime: string, eventActionCode: string, displayName: string, patientId: string) => ({
    _id: oid(`audit-${n}`),
    rawMessage: `<AuditMessage><EventIdentification EventDateTime="${eventDateTime}" EventActionCode="${eventActionCode}"/></AuditMessage>`,
    syslog: { prival: 85, facilityID: 10, severityID: 5, facility: 'authpriv', severity: 'notice', type: 'RFC5424', time: eventDateTime, host: 'openhim', appName: 'openhim', msgID: 'IHE+RFC-3881' },
    eventIdentification: { eventDateTime, eventOutcomeIndicator: '0', eventActionCode, eventID: { code: '110112', displayName, codeSystemName: 'DCM' } },
    activeParticipant: [{ userID: 'chw', alternativeUserID: '1', userIsRequestor: 'true', networkAccessPointID: '10.0.0.12', networkAccessPointTypeCode: '2' }],
    auditSourceIdentification: { auditSourceID: 'openhim' },
    participantObjectIdentification: [{ participantObjectID: `${patientId}^^^&1.2.3&ISO`, participantObjectTypeCode: '1', participantObjectTypeCodeRole: '1' }],
  });
  const audits = [
    audit(1, '2024-03-01T10:05:00.000Z', 'C', 'Import', 'NID-1001'),
    audit(2, '2024-03-02T08:00:00.000Z', 'E', 'Query', 'NID-1002'),
  ];
  for (const a of audits) store.create('audits', a._id, a);
}
