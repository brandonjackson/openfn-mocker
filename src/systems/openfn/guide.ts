import type { SandboxExample, SystemGuide } from '../types.js';
import { ID } from './seed.js';

/**
 * Sandbox guide for the openfn (Lightning) system. Paths match the Lightning
 * REST resources the generic verbs target, and run in order against the seeded
 * organisation: look at the history, then change things.
 */
const get = (path: string, label: string, id?: string): SandboxExample => ({ method: 'GET', path: `/api/${path}`, label, ...(id ? { id } : {}) });
const send = (method: 'POST' | 'PUT' | 'PATCH', path: string, label: string, body: unknown, id?: string): SandboxExample =>
  ({ method, path: `/api/${path}`, label, body: JSON.stringify(body, null, 2), ...(id ? { id } : {}) });

const P = `projects/${ID.project}`;
const NEW = { project: 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', workflow: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2', job: 'b3b3b3b3-b3b3-4b3b-8b3b-b3b3b3b3b3b3', trigger: 'b4b4b4b4-b4b4-4b4b-8b4b-b4b4b4b4b4b4' };

export const guide: SystemGuide = {
  title: 'OpenFn (Lightning)',
  docs: 'https://docs.openfn.org/adaptors/packages/openfn-docs',
  blurb:
    'The OpenFn platform (Lightning) API: watch your runs, and manage projects, workflows and credentials from a workflow. The adaptor exposes generic get / post / request verbs over it, with a Bearer access token. Lists come 10 to a page (page, page_size up to 100). Jobs are read-only; change them through their workflow. Errors are RFC 9457 problem documents: branch on code. Any token works on every route here; on a real instance /api/users needs a service account token, and creating or deleting a credential needs a personal one.',
  auth: 'API key (Bearer access token)',
  examples: [
    // Watching what ran
    get('runs?state=failed,crashed,exception', 'List runs that went wrong', 'listRuns'),
    get(`${P}/runs?inserted_after=2025-01-01T00:00:00Z`, "List a project's runs since a date"),
    get(`runs/${ID.runFailed}`, 'See why a run failed'),
    get(`${P}/runs/${ID.runOk}`, 'Read one run in a project'),
    get(`log_lines?run_id=${ID.runFailed}&level=error`, 'Read the errors a run logged'),
    get('work_orders?state=pending,running', 'List work orders still in progress'),
    get(`${P}/work_orders?workflow_id=${ID.workflow}`, "List a workflow's work orders"),
    get(`work_orders/${ID.workOrderFailed}`, 'Read a work order'),
    get(`${P}/work_orders/${ID.workOrderOk}`, 'Read a work order in a project'),

    // Projects and what is in them
    get('projects', 'List projects', 'listProjects'),
    get(P, 'Read a project and its members', 'getProject'),
    get('workflows', 'List every workflow, with its jobs'),
    get(`${P}/workflows`, "List a project's workflows"),
    get(`workflows/${ID.workflow}`, 'Read a workflow'),
    get(`${P}/workflows/${ID.workflowReport}`, 'Read a workflow in a project'),
    get('jobs', 'List jobs', 'listJobs'),
    get(`jobs/${ID.jobFetch}`, 'Fetch a job by id', 'getJob'),
    get(`${P}/jobs?page_size=50`, "List a project's jobs"),
    get(`${P}/jobs/${ID.jobSync}`, 'Read a job in a project'),

    // Building workflows
    send('POST', `${P}/workflows`, 'Create a workflow (ids only join its parts together)', {
      name: 'Send appointment reminders',
      triggers: [{ id: 'every-morning', type: 'cron', cron_expression: '0 7 * * *', enabled: true }],
      jobs: [{ id: 'remind', name: 'Send reminders', adaptor: '@openfn/language-http@latest', body: "post('/messages', $.data);" }],
      edges: [{ source_trigger_id: 'every-morning', target_job_id: 'remind', condition_type: 'always' }],
    }),
    send('PATCH', `${P}/workflows/${ID.workflowReport}`, 'Rename a workflow', { name: 'Nightly stock levels' }),
    send('PUT', `${P}/workflows/${ID.workflowReport}`, 'Pause a workflow by switching off its trigger', { triggers: [{ id: ID.triggerCron, enabled: false }] }),

    // Projects as code
    get(`provision/${ID.project}`, 'Export a project as a provisioning document'),
    get(`provision/yaml?id=${ID.project}`, 'Export a project as YAML'),
    send('POST', 'provision', 'Deploy a project from a document', {
      id: NEW.project, name: 'clinic-reminders',
      workflows: [{
        id: NEW.workflow, name: 'Welcome new patients',
        jobs: [{ id: NEW.job, name: 'Say welcome', adaptor: '@openfn/language-common@latest', body: 'fn(state => state);' }],
        triggers: [{ id: NEW.trigger, type: 'webhook', enabled: true }],
        edges: [{ id: 'b5b5b5b5-b5b5-4b5b-8b5b-b5b5b5b5b5b5', source_trigger_id: NEW.trigger, target_job_id: NEW.job, condition_type: 'always' }],
      }],
    }),
    send('PUT', `projects/${ID.projectSandbox}`, 'Rename a project and describe it', { name: 'training', description: 'Practice project for new staff.' }),

    // Credentials and collections
    get('credentials', 'List your credentials'),
    get(`${P}/credentials`, "List a project's credentials"),
    send('POST', 'credentials', 'Create a credential', {
      name: 'Twilio', schema: 'twilio', credential_bodies: [{ name: 'main', body: { accountSid: 'AC0000', authToken: 'example' } }], project_credentials: [{ project_id: ID.project }],
    }, 'createCredential'),
    get(`credentials/${ID.credential}`, 'Read a credential, without its secrets'),
    send('PUT', `credentials/${ID.credential}`, "Rotate a credential's secrets", {
      name: 'DHIS2 production', credential_bodies: [{ name: 'main', body: { hostUrl: 'https://dhis2.example.org', username: 'openfn', password: 'example' } }],
    }),
    { method: 'DELETE', path: `/api/credentials/${ID.credentialSpare}`, label: 'Delete a credential nothing uses (204)' },
    send('PUT', `${P}/collections/c0c0c0c0-c0c0-4c0c-8c0c-c0c0c0c0c0c0`, 'Create a collection', { name: 'patient-ids' }),
    get(`${P}/collections/${ID.collection}`, 'Read a collection'),

    // Setting up an instance, with a service account
    {
      method: 'POST', path: '/api/oauth/token', label: "Exchange a service account's assertion for a token", contentType: 'application/x-www-form-urlencoded',
      body: new URLSearchParams({
        grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: 'header.claims.signature', scope: 'users:read users:write',
      }).toString(),
    },
    get('users?email=joseph.kamau@example.org', 'Find a user by email'),
    get(`users/${ID.user}`, 'Read a user'),
    send('POST', 'users', 'Create a user', { email: 'mariama.jalloh@example.org', password: 'a long passphrase', first_name: 'Mariama', last_name: 'Jalloh', confirmed: true }),
    send('PATCH', `users/${ID.userEditor}`, 'Make a user a superuser', { role: 'superuser' }),
  ],
};
