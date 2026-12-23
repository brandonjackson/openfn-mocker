import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openhim system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 *
 * Ids below are the seeded records' (see seed.ts `oid`). Creates return a text
 * confirmation rather than the new doc (as OpenHIM core does), so the read,
 * update and delete examples use seeded records: the delete examples target
 * ones seeded to be disposable (a disabled channel, a retired client, a
 * completed task, a test transaction, the lab pilot's role, contacts and
 * mediator).
 */
const CHANNEL_CHW = '6368616e2d63687700000000';
const CHANNEL_DHIS2 = '6368616e2d64686973320000';
const CHANNEL_LEGACY = '6368616e2d6c656761637900';
const CLIENT_CHW = '636c69656e742d6368770000';
const CLIENT_REPORTER = '636c69656e742d7265700000';
const CLIENT_RETIRED = '636c69656e742d6f6c640000';
const TASK_COMPLETED = '7461736b2d31000000000000';
const TASK_PAUSED = '7461736b2d32000000000000';
const TXN_1 = '74786e2d3100000000000000';
const TXN_FAILED = '74786e2d3300000000000000';
const TXN_TEST = '74786e2d7465737400000000';
const CHANNEL_SYNC = '6368616e2d73796e63000000';
const GROUP_SUPPORT = '6772702d6f70730000000000';
const GROUP_PILOT = '6772702d70696c6f74000000';
const AUDIT_1 = '61756469742d310000000000';
const MEDIATOR_CHW = 'urn:mediator:chw-encounters';
const MEDIATOR_LAB = 'urn:mediator:legacy-lab';
const MARCH = 'startDate=2024-03-01T00:00:00Z&endDate=2024-03-31T23:59:59Z';

const json = (body: unknown) => JSON.stringify(body, null, 2);

export const guide: SystemGuide = {
  title: 'OpenHIM',
  docs: 'https://docs.openfn.org/adaptors/packages/openhim-docs',
  blurb:
    'Health information mediator (OpenHIE). Manages the OpenHIM Core API: channels, clients, transactions, rerun tasks, metrics, roles, contact groups, mediators, audits and metadata export/import, as Mongo docs keyed by a 24-hex _id (roles by name, mediators by URN). Plus a sample /chw/encounter mediator route. Lists return bare arrays; creates, updates (PUT, which merges into the stored doc) and deletes return a short text confirmation, as OpenHIM core does.',
  auth: 'Basic auth (username & password)',
  examples: [
    // Channels
    { id: 'channels-list', method: 'GET', path: '/channels', label: 'List channels (getChannels)' },
    { id: 'channels-get', method: 'GET', path: `/channels/${CHANNEL_CHW}`, label: 'Read one channel (getChannels(channelId))' },
    {
      id: 'channels-create',
      method: 'POST',
      path: '/channels',
      label: 'Create a channel (createChannel)',
      body: json({
        name: 'FHIR Server',
        urlPattern: '^/fhir/.*$',
        methods: ['GET', 'POST'],
        type: 'http',
        allow: ['fhir'],
        routes: [{ name: 'HAPI FHIR', host: 'hapi-fhir', port: 8080, primary: true }],
      }),
    },
    {
      id: 'channels-update',
      method: 'PUT',
      path: `/channels/${CHANNEL_DHIS2}`,
      label: 'Update a channel (narrow it to POST)',
      body: json({
        name: 'DHIS2 Reporting',
        description: 'Monthly facility reports to DHIS2',
        urlPattern: '^/dhis2/.*$',
        methods: ['POST'],
        type: 'http',
        status: 'enabled',
        allow: ['reporter'],
        routes: [{ name: 'DHIS2', host: 'dhis2.example.org', port: 443, secured: true, primary: true }],
      }),
    },
    { id: 'channels-delete', method: 'DELETE', path: `/channels/${CHANNEL_LEGACY}`, label: 'Delete the disabled legacy channel' },

    { id: 'channels-audits', method: 'GET', path: `/channels/${CHANNEL_DHIS2}/audits`, label: "A channel's change history" },
    { id: 'channels-trigger', method: 'POST', path: `/channels/${CHANNEL_SYNC}/trigger`, label: 'Run a polling channel now' },

    // Clients
    { id: 'clients-list', method: 'GET', path: '/clients', label: 'List clients (getClients)' },
    { id: 'clients-get', method: 'GET', path: `/clients/${CLIENT_CHW}`, label: 'Read one client (getClients(clientId))' },
    {
      id: 'clients-create',
      method: 'POST',
      path: '/clients',
      label: 'Register a client (createClient)',
      body: json({ clientID: 'fhir-server', name: 'FHIR Server', roles: ['fhir'], organization: 'MoHS' }),
    },
    {
      id: 'clients-update',
      method: 'PUT',
      path: `/clients/${CLIENT_REPORTER}`,
      label: 'Update a client (add a role)',
      body: json({ clientID: 'reporter', name: 'Facility Reporter', roles: ['reporter', 'fhir'], organization: 'MoHS' }),
    },
    { id: 'clients-delete', method: 'DELETE', path: `/clients/${CLIENT_RETIRED}`, label: 'Remove the retired pilot client' },

    { id: 'clients-domain', method: 'GET', path: '/clients/domain/chw.example.org', label: 'Find a client by its domain' },
    { id: 'clients-name', method: 'GET', path: `/clients/${CLIENT_CHW}/clientName`, label: "Read only a client's name" },

    // Transactions
    { id: 'transactions-list', method: 'GET', path: '/transactions?filterLimit=5&filterPage=0', label: 'List transactions (getTransactions)' },
    { id: 'transactions-get', method: 'GET', path: `/transactions/${TXN_1}`, label: 'Read one transaction (getTransactions({ transactionId }))' },

    {
      id: 'transactions-failed',
      method: 'GET',
      path: `/transactions?filterLimit=50&filterPage=0&filterRepresentation=full&filters=${encodeURIComponent(JSON.stringify({ status: 'Failed', 'response.status': '5xx' }))}`,
      label: 'Failed transactions with their bodies',
    },
    { id: 'transactions-client', method: 'GET', path: `/transactions/clients/${CLIENT_CHW}`, label: "One client's transactions" },
    {
      id: 'transactions-create',
      method: 'POST',
      path: '/transactions',
      label: 'Record a transaction handled outside OpenHIM',
      body: json({
        clientID: CLIENT_CHW,
        channelID: CHANNEL_CHW,
        status: 'Successful',
        request: { path: '/chw/encounter', method: 'POST', timestamp: '2024-03-05T07:30:00.000Z' },
        response: { status: 201, timestamp: '2024-03-05T07:30:00.400Z' },
      }),
    },
    {
      id: 'transactions-update',
      method: 'PUT',
      path: `/transactions/${TXN_FAILED}`,
      label: 'Mark a failed transaction as resolved',
      body: json({ status: 'Completed', properties: { resolvedBy: 'openfn' } }),
    },
    { id: 'transactions-delete', method: 'DELETE', path: `/transactions/${TXN_TEST}`, label: 'Delete a test transaction' },
    {
      id: 'bulkrerun',
      method: 'POST',
      path: '/bulkrerun',
      label: 'Rerun every transaction of a channel (after an outage)',
      body: json({ filters: { channelID: CHANNEL_DHIS2 }, batchSize: 5, pauseQueue: true }),
    },

    // Metrics
    { id: 'metrics', method: 'GET', path: `/metrics?${MARCH}`, label: "A month's transaction totals" },
    { id: 'metrics-channels', method: 'GET', path: `/metrics/channels?${MARCH}`, label: 'Totals per channel' },
    { id: 'metrics-channel', method: 'GET', path: `/metrics/channels/${CHANNEL_DHIS2}?${MARCH}`, label: 'Totals for one channel' },
    { id: 'metrics-daily', method: 'GET', path: `/metrics/timeseries/day?${MARCH}`, label: 'Transactions per day' },
    { id: 'metrics-daily-channels', method: 'GET', path: `/metrics/timeseries/day/channels?${MARCH}`, label: 'Transactions per day and channel' },
    { id: 'metrics-hourly-channel', method: 'GET', path: `/metrics/timeseries/hour/channels/${CHANNEL_DHIS2}?${MARCH}`, label: "One channel's transactions per hour" },

    // Rerun tasks
    { id: 'tasks-list', method: 'GET', path: '/tasks?filterLimit=10&filterPage=0', label: 'List rerun tasks (getTasks)' },
    { id: 'tasks-get', method: 'GET', path: `/tasks/${TASK_COMPLETED}`, label: 'Read one task (getTasks({ taskId }))' },
    {
      id: 'tasks-create',
      method: 'POST',
      path: '/tasks',
      label: 'Rerun a transaction (createTask)',
      body: json({ tids: [TXN_1], batchSize: 1, paused: true }),
    },
    {
      id: 'tasks-update',
      method: 'PUT',
      path: `/tasks/${TASK_PAUSED}`,
      label: 'Resume a paused task',
      body: json({ status: 'Queued', user: 'root@openhim.org', remainingTransactions: 1, totalTransactions: 1, batchSize: 1 }),
    },
    { id: 'tasks-delete', method: 'DELETE', path: `/tasks/${TASK_COMPLETED}`, label: 'Delete a completed task' },

    // Roles
    { id: 'roles-list', method: 'GET', path: '/roles', label: 'List roles and their permissions' },
    { id: 'roles-get', method: 'GET', path: '/roles/operator', label: 'Read one role' },
    {
      id: 'roles-create',
      method: 'POST',
      path: '/roles',
      label: 'Create a role that sees one channel',
      body: json({ name: 'district-viewer', permissions: { 'channel-view-specified': [CHANNEL_DHIS2], 'transaction-view-specified': [CHANNEL_DHIS2] } }),
    },
    {
      id: 'roles-update',
      method: 'PUT',
      path: '/roles/operator',
      label: 'Let operators see the audit trail',
      body: json({ name: 'operator', permissions: { 'channel-view-all': true, 'transaction-view-all': true, 'transaction-rerun-all': true, 'audit-trail-view': true } }),
    },
    { id: 'roles-delete', method: 'DELETE', path: '/roles/pilot-viewer', label: "Delete the finished pilot's role" },

    // Contact groups (who channel alerts notify)
    { id: 'groups-list', method: 'GET', path: '/groups', label: 'List the contact groups alerts go to' },
    { id: 'groups-get', method: 'GET', path: `/groups/${GROUP_SUPPORT}`, label: 'Read one contact group' },
    {
      id: 'groups-create',
      method: 'POST',
      path: '/groups',
      label: 'Create a contact group',
      body: json({ group: 'District Health Officers', users: [{ user: 'dho@example.org', method: 'email', maxAlerts: '1 per day' }] }),
    },
    {
      id: 'groups-update',
      method: 'PUT',
      path: `/groups/${GROUP_SUPPORT}`,
      label: 'Change who is on call',
      body: json({ group: 'Integration Support', users: [{ user: 'oncall@example.org', method: 'email', maxAlerts: 'no max' }] }),
    },
    { id: 'groups-delete', method: 'DELETE', path: `/groups/${GROUP_PILOT}`, label: "Delete the finished pilot's contacts" },

    // Mediators
    { id: 'mediators-list', method: 'GET', path: '/mediators', label: 'List registered mediators' },
    { id: 'mediators-get', method: 'GET', path: `/mediators/${MEDIATOR_CHW}`, label: 'Read one mediator by URN' },
    {
      id: 'mediators-register',
      method: 'POST',
      path: '/mediators',
      label: 'Register a mediator',
      body: json({
        urn: 'urn:mediator:openfn-facility-sync',
        version: '1.0.0',
        name: 'OpenFn Facility Sync',
        endpoints: [{ name: 'OpenFn webhook', host: 'app.openfn.org', port: 443, path: '/i/facility-sync', type: 'http', secured: true, primary: true }],
      }),
    },
    {
      id: 'mediators-heartbeat',
      method: 'POST',
      path: `/mediators/${MEDIATOR_CHW}/heartbeat`,
      label: 'Report a mediator is up and fetch its config',
      body: json({ uptime: 5025.3, config: true }),
    },
    {
      id: 'mediators-config',
      method: 'PUT',
      path: `/mediators/${MEDIATOR_CHW}/config`,
      label: "Change a mediator's configuration",
      body: json({ fhirServerUrl: 'https://fhir.example.org/fhir', batchSize: 50 }),
    },
    {
      id: 'mediators-channels',
      method: 'POST',
      path: `/mediators/${MEDIATOR_CHW}/channels`,
      label: 'Install a channel the mediator ships with',
      body: json(['CHW Referrals']),
    },
    { id: 'mediators-delete', method: 'DELETE', path: `/mediators/${MEDIATOR_LAB}`, label: 'Remove the legacy lab mediator' },

    // Audits, server status and configuration backup
    { id: 'audits-list', method: 'GET', path: '/audits?filterLimit=20&filterPage=0', label: 'List ATNA audit records' },
    { id: 'audits-get', method: 'GET', path: `/audits/${AUDIT_1}`, label: 'Read one audit record in full' },
    { id: 'heartbeat', method: 'GET', path: '/heartbeat', label: 'Is OpenHIM up, and are its mediators?' },
    { id: 'about', method: 'GET', path: '/about', label: 'Core version and server timezone' },
    { id: 'metadata-export', method: 'GET', path: '/metadata', label: 'Export the whole configuration' },
    {
      id: 'metadata-validate',
      method: 'POST',
      path: '/metadata/validate',
      label: 'Check configuration for conflicts before importing it',
      body: json({ Clients: [{ clientID: 'chw', name: 'CHW Mobile App', roles: ['chw'] }, { clientID: 'emr', name: 'District EMR', roles: ['fhir'] }] }),
    },
    {
      id: 'metadata-import',
      method: 'POST',
      path: '/metadata',
      label: 'Import configuration from another server',
      body: json({ Clients: [{ clientID: 'emr', name: 'District EMR', roles: ['fhir'] }] }),
    },

    // Sample mediator route
    {
      id: 'encounter',
      method: 'POST',
      path: '/chw/encounter',
      label: 'Post a CHW encounter (createEncounter)',
      body: json({ patient: 'Jane Doe', observations: [{ code: 'temp', value: 37.2 }] }),
    },
  ],
};
