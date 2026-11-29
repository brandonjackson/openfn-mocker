import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed, makeSfId } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * Salesforce, as reached by the jsforce-backed `@openfn/language-salesforce`
 * adaptor. The adaptor first performs a SOAP username/password login (deriving
 * the session id + instance URL from the XML response), then talks to the REST
 * Data API (`/services/data/vXX.X/...`). This mock models both:
 *  - the SOAP login handshake (returns XML)
 *  - the REST sObject CRUD routes (create/retrieve/update/delete/describe)
 *  - the SOQL `query` endpoint (parses the sObject name out of the `?q=` SOQL)
 * Auth is accept-all: the login handshake happens before a session id exists,
 * so gating it would just block the adaptor.
 */

/** API versions GET /services/data lists, newest last (as Salesforce does). */
const API_VERSIONS: Array<[string, string]> = [
  ['50.0', "Winter '21"],
  ['59.0', "Winter '24"],
  ['62.0', "Winter '25"],
  ['67.0', "Summer '26"],
];

/** Key prefixes Describe Global reports for the standard objects the mock knows. */
const SOBJECT_PREFIXES = new Map<string, string>([
  ['Account', '001'],
  ['Contact', '003'],
  ['Lead', '00Q'],
  ['Opportunity', '006'],
  ['Campaign', '701'],
  ['CampaignMember', '00v'],
  ['Case', '500'],
  ['Task', '00T'],
]);

/** Reports GET /analytics/reports lists (report ids start with 00O). */
const REPORTS = [
  { id: '00O000000000001AAA', name: 'Open Cases by Owner' },
  { id: '00O000000000002AAA', name: 'New Leads This Month' },
];

/** Standard invocable actions the mock accepts at /actions/standard/:actionName. */
const STANDARD_ACTIONS = new Set(['emailSimple', 'chatterPost', 'submit', 'customNotificationAction']);

const plugin: MockSystemPlugin = {
  name: 'salesforce',
  auth: { required: false },
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'bearer', value: 'mock-session-id' },
    fields: [
      { name: 'loginUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'user@example.com' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
      { name: 'securityToken', role: 'secret', secret: { charset: 'alnum', length: 24 } },
      { name: 'apiVersion', role: 'static', value: '50.0' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // --- SOAP login (jsforce) ---------------------------------------------
    // jsforce POSTs a SOAP login envelope here and reads sessionId + serverUrl
    // from the XML reply (it derives the instance URL from the serverUrl host,
    // ignoring the path, so the mount prefix is harmless).
    app.post('/services/Soap/u/:version', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const version = String(params.version);
      const origin = `${req.protocol}://${req.headers.host}`;
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns="urn:partner.soap.sforce.com">
  <soapenv:Body>
    <loginResponse>
      <result>
        <metadataServerUrl>${origin}/services/Soap/m/${version}</metadataServerUrl>
        <passwordExpired>false</passwordExpired>
        <sandbox>false</sandbox>
        <serverUrl>${origin}/services/Soap/u/${version}</serverUrl>
        <sessionId>mock-session-id</sessionId>
        <userId>005000000000001AAA</userId>
        <userInfo><organizationId>00D000000000001EAA</organizationId><userEmail>user@example.com</userEmail></userInfo>
      </result>
    </loginResponse>
  </soapenv:Body>
</soapenv:Envelope>`;
      reply.header('content-type', 'text/xml');
      return xml;
    });

    // --- OAuth2 token exchange (alternative to the SOAP login) ------------
    app.post('/services/oauth2/token', async (req) => {
      const origin = `${req.protocol}://${req.headers.host}`;
      return {
        access_token: 'mock-session-id',
        instance_url: origin,
        token_type: 'Bearer',
        issued_at: String(Date.now()),
        id: `${origin}/id/00D000000000001EAA/005000000000001AAA`,
        signature: 'mock-signature',
      };
    });

    // --- REST Data API ----------------------------------------------------
    // describe MUST be registered before the /:id route so the literal
    // `describe` segment is not captured as a record id.
    app.get('/services/data/:ver/sobjects/:type/describe', async (req) => {
      const { type } = req.params as Record<string, any>;
      return {
        name: type,
        label: type,
        labelPlural: `${type}s`,
        keyPrefix: '001',
        createable: true,
        updateable: true,
        deletable: true,
        queryable: true,
        fields: [
          { name: 'Id', type: 'id', label: 'Record ID' },
          { name: 'Name', type: 'string', label: 'Name' },
        ],
      };
    });

    // Create an sObject record.
    app.post('/services/data/:ver/sobjects/:type', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const type = String(params.type);
      const body = (req.body ?? {}) as Record<string, any>;
      const id = makeSfId();
      const record = { Id: id, ...body, attributes: { type } };
      store.create(type, id, record);
      reply.code(201);
      return { id, success: true, errors: [] };
    });

    // Retrieve a single record by Id.
    app.get('/services/data/:ver/sobjects/:type/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const ver = String(params.ver);
      const type = String(params.type);
      const id = String(params.id);
      const found = store.get(type, id);
      if (!found) {
        reply.code(404);
        return [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }];
      }
      return {
        ...found,
        attributes: { type, url: `/services/data/${ver}/sobjects/${type}/${id}` },
      };
    });

    // Update a record (PATCH) — Salesforce returns 204 No Content.
    app.patch('/services/data/:ver/sobjects/:type/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      const type = String(params.type);
      const id = String(params.id);
      const body = (req.body ?? {}) as Record<string, any>;
      store.update(type, id, body);
      reply.code(204);
      return null;
    });

    // Delete a record — 204 No Content.
    app.delete('/services/data/:ver/sobjects/:type/:id', async (req, reply) => {
      const params = req.params as Record<string, any>;
      store.destroy(String(params.type), String(params.id));
      reply.code(204);
      return null;
    });

    // --- Composite sObjects collection endpoints --------------------------
    // jsforce (and thus the adaptor's upsert/destroy) switches to these
    // collection endpoints whenever it is handed an array of records/ids — which
    // the adaptor always does. Both return an array of { id, success, errors }
    // save results (HTTP 200).

    // upsert(type, records, extIdField) -> PATCH .../composite/sobjects/:type/:extIdField
    // with { allOrNone, records: [{ <extIdField>, attributes:{type}, ...fields }] }.
    app.patch('/services/data/:ver/composite/sobjects/:type/:extIdField', async (req) => {
      const type = String((req.params as Record<string, any>).type);
      const body = (req.body ?? {}) as Record<string, any>;
      const records = Array.isArray(body.records) ? body.records : [];
      return records.map((rec: Record<string, any>) => {
        const id = makeSfId();
        const { attributes: _attributes, ...fields } = rec;
        store.create(type, id, { Id: id, ...fields, attributes: { type } });
        return { id, success: true, errors: [], created: true };
      });
    });

    // destroy(type, ids) -> DELETE .../composite/sobjects?ids=<csv>[&allOrNone=true]
    // (the sObject type is not in the URL, so delete best-effort across every
    // collection; each id yields one success result).
    app.delete('/services/data/:ver/composite/sobjects', async (req) => {
      const ids = String((req.query as Record<string, any>).ids ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return ids.map((id) => {
        for (const c of store.collections()) store.destroy(c, id);
        return { id, success: true, errors: [] };
      });
    });

    // SOQL query — parse the sObject name out of the `?q=` clause.
    app.get('/services/data/:ver/query', async (req) => {
      const params = req.params as Record<string, any>;
      const ver = String(params.ver);
      const q = String((req.query as Record<string, any>).q ?? '');
      const match = q.match(/from\s+(\w+)/i);
      if (!match) return { totalSize: 0, done: true, records: [] };
      const type = match[1];
      const records = store.list(type).map((r) => ({
        ...r,
        attributes: { type, url: `/services/data/${ver}/sobjects/${type}/${r.Id}` },
      }));
      return { totalSize: records.length, done: true, records };
    });

    // --- Discovery --------------------------------------------------------
    // GET /services/data — every API version the org serves.
    app.get('/services/data', async () =>
      API_VERSIONS.map(([version, label]) => ({ label, url: `/services/data/v${version}`, version })),
    );

    // GET /services/data/vXX.X — the resources available in one version.
    app.get('/services/data/:ver', async (req) => {
      const ver = String((req.params as Record<string, any>).ver);
      const names = ['sobjects', 'query', 'queryAll', 'search', 'limits', 'actions', 'composite', 'analytics', 'tooling', 'ui-api', 'jobs'];
      return Object.fromEntries(names.map((n) => [n, `/services/data/${ver}/${n}`]));
    });

    // GET /services/data/vXX.X/limits — org limits keyed by name.
    app.get('/services/data/:ver/limits', async () => ({
      DailyApiRequests: { Max: 15000, Remaining: 14987 },
      DailyBulkApiBatches: { Max: 15000, Remaining: 15000 },
      DailyBulkV2QueryJobs: { Max: 10000, Remaining: 10000 },
      DataStorageMB: { Max: 1024, Remaining: 1019 },
      FileStorageMB: { Max: 2048, Remaining: 2047 },
      SingleEmail: { Max: 5000, Remaining: 5000 },
    }));

    // GET /services/data/vXX.X/sobjects — Describe Global. The literal
    // `sobjects` segment is matched before `/:ver/:x` style routes by Fastify.
    app.get('/services/data/:ver/sobjects', async (req) => {
      const ver = String((req.params as Record<string, any>).ver);
      const types = [...new Set([...SOBJECT_PREFIXES.keys(), ...dataCollections(store)])];
      return {
        encoding: 'UTF-8',
        maxBatchSize: 200,
        sobjects: types.map((name) => ({
          name,
          label: name,
          labelPlural: `${name}s`,
          ...(SOBJECT_PREFIXES.has(name) ? { keyPrefix: SOBJECT_PREFIXES.get(name) } : {}),
          custom: name.endsWith('__c'),
          queryable: true,
          createable: true,
          updateable: true,
          deletable: true,
          urls: {
            sobject: `/services/data/${ver}/sobjects/${name}`,
            describe: `/services/data/${ver}/sobjects/${name}/describe`,
            rowTemplate: `/services/data/${ver}/sobjects/${name}/{ID}`,
          },
        })),
      };
    });

    // GET /services/data/vXX.X/search?q=FIND {term} ... RETURNING A(...), B(...)
    // SOSL: match the term against every string field of the RETURNING objects
    // (all seeded objects when there is no RETURNING clause).
    app.get('/services/data/:ver/search', async (req) => {
      const ver = String((req.params as Record<string, any>).ver);
      const q = String((req.query as Record<string, any>).q ?? '');
      const term = (q.match(/FIND\s*\{([^}]*)\}/i)?.[1] ?? '').replace(/\*/g, '').trim().toLowerCase();
      const returning = q.match(/RETURNING\s+(.+)$/i)?.[1];
      const types = returning
        ? [...returning.matchAll(/(\w+)\s*(?:\([^)]*\))?/g)].map((m) => m[1]).filter((t) => !/^(LIMIT|WHERE|ORDER|BY|ASC|DESC)$/i.test(t))
        : dataCollections(store);
      const searchRecords = types.flatMap((type) =>
        store
          .list(type)
          .filter((r) => !term || Object.values(r).some((v) => typeof v === 'string' && v.toLowerCase().includes(term)))
          .map((r) => {
            const { attributes: _a, ...fields } = r;
            return { attributes: { type, url: `/services/data/${ver}/sobjects/${type}/${r.Id}` }, ...fields };
          }),
      );
      return { searchRecords };
    });

    // --- User Interface API ----------------------------------------------
    // GET /services/data/vXX.X/ui-api/records/:recordId?fields=Account.Name,...
    // The record as UI API shapes it: every field as { value, displayValue }.
    // `fields`/`optionalFields` (Object.Field, comma-separated) narrow the
    // field set; with neither, every stored field is returned.
    app.get('/services/data/:ver/ui-api/records/:recordId', async (req, reply) => {
      const recordId = String((req.params as Record<string, any>).recordId);
      const query = req.query as Record<string, any>;
      const hit = dataCollections(store)
        .map((type) => ({ type, rec: store.get(type, recordId) as Record<string, any> | undefined }))
        .find((h) => h.rec);
      if (!hit?.rec) {
        reply.code(404);
        return [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }];
      }
      const { attributes: _a, ...stored } = hit.rec;
      const wanted = [query.fields, query.optionalFields]
        .filter(Boolean)
        .flatMap((v) => String(v).split(','))
        .map((f) => f.trim().split('.').pop()!)
        .filter(Boolean);
      const names = wanted.length ? wanted.filter((n) => n in stored) : Object.keys(stored);
      const now = new Date().toISOString();
      return {
        apiName: hit.type,
        childRelationships: {},
        fields: Object.fromEntries(names.map((n) => [n, { displayValue: null, value: stored[n] ?? null }])),
        id: recordId,
        lastModifiedById: '005000000000001AAA',
        lastModifiedDate: now,
        recordTypeId: null,
        systemModstamp: now,
      };
    });

    // --- Reports and Dashboards REST API ---------------------------------
    // GET /services/data/vXX.X/analytics/reports — the reports the user most
    // recently viewed, each with links to describe and run it.
    app.get('/services/data/:ver/analytics/reports', async (req) => {
      const ver = String((req.params as Record<string, any>).ver);
      return REPORTS.map(({ id, name }) => ({
        name,
        id,
        url: `/services/data/${ver}/analytics/reports/${id}`,
        describeUrl: `/services/data/${ver}/analytics/reports/${id}/describe`,
        instancesUrl: `/services/data/${ver}/analytics/reports/${id}/instances`,
      }));
    });

    // --- Tooling API -----------------------------------------------------
    // GET /services/data/vXX.X/tooling/query?q=SELECT ... FROM ApexClass
    // Serves the seeded Tooling records (ApexClass, ApexTrigger) for the
    // object named after FROM.
    app.get('/services/data/:ver/tooling/query', async (req) => {
      const ver = String((req.params as Record<string, any>).ver);
      const q = String((req.query as Record<string, any>).q ?? '');
      const type = q.match(/from\s+(\w+)/i)?.[1] ?? '';
      const records = store.list(`tooling:${type}`).map((r) => ({
        attributes: { type, url: `/services/data/${ver}/tooling/sobjects/${type}/${r.Id}` },
        ...r,
      }));
      return { size: records.length, totalSize: records.length, done: true, entityTypeName: type, records };
    });

    // --- Invocable actions ------------------------------------------------
    // POST /services/data/vXX.X/actions/standard/:actionName with { inputs: [...] }
    // returns one result per input. emailSimple is the common one (send an email).
    app.post('/services/data/:ver/actions/standard/:actionName', async (req, reply) => {
      const actionName = String((req.params as Record<string, any>).actionName);
      const body = (req.body ?? {}) as Record<string, any>;
      if (!Array.isArray(body.inputs)) {
        reply.code(400);
        return [{ errorCode: 'JSON_PARSER_ERROR', message: 'Missing required top-level key: inputs' }];
      }
      if (!STANDARD_ACTIONS.has(actionName)) {
        reply.code(404);
        return [{ errorCode: 'NOT_FOUND', message: `The requested resource does not exist: ${actionName}` }];
      }
      return body.inputs.map(() => ({
        actionName,
        errors: null,
        isSuccess: true,
        outputValues: actionName === 'chatterPost' ? { feedItemId: makeSfId('0D5') } : null,
      }));
    });
  },

  seed,
};

export default plugin;

/** The Data API sObject collections (Tooling records live under `tooling:*`). */
function dataCollections(store: DataStore): string[] {
  return store.collections().filter((c) => !c.includes(':'));
}
