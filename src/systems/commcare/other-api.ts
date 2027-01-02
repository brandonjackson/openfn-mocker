import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { applyChange, inbound } from './case-v2.js';
import { makeForm } from './seed.js';
import { answer, bad, first, inRange, missing, Refused, type Query, type Row } from './tastypie.js';
import { caseBlocks, parseXForm } from './xml.js';

/**
 * Everything the adaptor reaches outside the Data API's resource pattern: form
 * submission, spreadsheet uploads, messaging events, custom inbound APIs, and
 * the OData feeds behind exports and the Enterprise Console.
 */

const params = (req: FastifyRequest) => req.params as Row;
const query = (req: FastifyRequest) => (req.query ?? {}) as Query;
const origin = (req: FastifyRequest) => `${req.protocol}://${req.headers.host ?? 'localhost'}`;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

// ------------------------------------------------------------ form submission

const openRosa = (reply: FastifyReply, status: number, nature: string, message: string) => {
  // CommCare sends this XML as text/html, Django's default content type.
  reply.code(status).type('text/html; charset=utf-8');
  const text = message.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]!);
  return `<OpenRosaResponse xmlns="http://openrosa.org/http/response"><message nature="${nature}">${text}</message></OpenRosaResponse>`;
};

/** The text parts of a multipart body. Binary parts are only good for knowing they were sent. */
function parts(req: FastifyRequest): Record<string, string> {
  const body = typeof req.body === 'string' ? req.body : '';
  const boundary = String(req.headers['content-type'] ?? '').match(/boundary="?([^";]+)"?/)?.[1];
  if (!boundary) return {};
  return Object.fromEntries(
    body.split(`--${boundary}`).flatMap((part) => {
      const m = part.match(/^\r?\n([\s\S]*?)\r?\n\r?\n([\s\S]*?)\r?\n?$/);
      const name = m?.[1].match(/name="([^"]*)"/)?.[1];
      return m && name ? [[name, m[2]]] : [];
    })
  );
}

/** Store the form and carry out its case blocks, as submitting it to CommCare does. */
function receive(store: DataStore, req: FastifyRequest, reply: FastifyReply) {
  const { domain, app_id = null } = params(req);
  const xml = String(req.headers['content-type'] ?? '').startsWith('multipart/') ? parts(req).xml_submission_file : req.body;
  if (typeof xml !== 'string' || !xml.trim()) {
    reply.code(400).type('text/html; charset=utf-8');
    return 'Empty body or no xml_submission_file part';
  }
  let form: Row;
  try {
    ({ form } = parseXForm(xml));
  } catch (e) {
    return openRosa(reply, 422, 'processing_failure', `There was an error processing the form: ${(e as Error).message}`);
  }
  const meta = (form.meta ?? {}) as Row;
  const id = meta.instanceID || randomUUID();
  const userId = meta.userID || null;
  const record = makeForm({ id, domain, appId: app_id, userId, username: meta.username, fields: { '@name': '', '@version': '', '@uiVersion': '', ...form, meta } });
  record.metadata = form.meta ? { ...record.metadata, ...meta } : null;
  if (!form.meta) delete record.form.meta;
  for (const b of caseBlocks(form)) {
    const made = (typeof b.create === 'object' ? b.create : {}) as Row;
    const { case_name, case_type, owner_id, external_id, date_opened: _d, ...properties } = { ...made, ...(typeof b.update === 'object' ? b.update : {}) } as Row;
    const indices = Object.fromEntries(
      Object.entries((typeof b.index === 'object' ? b.index : {}) as Row).map(([k, v]) => [k, typeof v === 'object' ? { case_id: v['#text'], case_type: v['@case_type'], relationship: v['@relationship'] ?? 'child' } : { case_id: '' }])
    );
    applyChange(
      store,
      { case_id: b['@case_id'] ?? b.case_id, create: 'create' in b, case_name, case_type, owner_id, external_id, properties, indices, close: 'close' in b },
      b['@user_id'] ?? userId ?? '',
      id
    );
  }
  store.replace('forms', id, record);
  reply.header('X-CommCareHQ-FormID', id);
  return openRosa(reply, 201, 'submit_success', '   √   ');
}

// -------------------------------------------------------------------- uploads

function registerUploads(app: FastifyInstance, store: DataStore): void {
  // submitXls() and bulk('case-data'). Spreadsheets are accepted, not read.
  app.post('/a/:domain/importer/excel/bulk_upload_api/', async (req, reply) => {
    const f = parts(req);
    const refuse = (message: string) => (reply.code(500), { code: 500, message });
    if (f.file === undefined || !f.case_type) return refuse("Invalid POST request. Both 'file' and 'case_type' are required");
    if (!['case_id', 'external_id'].includes(f.search_field ?? 'case_id')) return refuse(`Illegal value for search_field: ${f.search_field}`);
    const id = randomUUID();
    store.create('uploads', id, { id, state: 2, progress: { percent: 100 }, result: { match_count: 0, created_count: 0, num_chunks: 1, errors: [] } });
    return { code: 200, message: 'success', status_url: `${origin(req)}/a/${params(req).domain}/importer/history/uploads/${id}/status` };
  });
  app.get('/a/:domain/importer/history/uploads/:upload_id/status', async (req, reply) =>
    answer(reply, () => {
      const u = store.get('uploads', params(req).upload_id);
      if (!u) throw missing();
      const { id: _id, ...status } = u;
      return status;
    })
  );
  // bulk('lookup-table'). Always HTTP 200: a refusal is a code of 405.
  app.post('/a/:domain/fixtures/fixapi/', async (req) => {
    const f = parts(req);
    if (f['file-to-upload'] === undefined || !/^(true|false)$/i.test(f.replace ?? '')) {
      return { message: "Invalid post request.Submit the form with field 'file-to-upload' and POST parameter 'replace'", code: 405 };
    }
    if (f.async?.toLowerCase() !== 'true') return { message: 'Successfully uploaded 1 tables.', code: 200 };
    const id = `dl-${randomUUID().replace(/-/g, '')}`;
    store.create('downloads', id, { id });
    return {
      message: 'File has been uploaded successfully and is queued for processing.', code: 200,
      status_url: `${origin(req)}/a/${params(req).domain}/fixtures/fixapi/status/${id}/`, download_id: id,
    };
  });
  app.get('/a/:domain/fixtures/fixapi/status/:download_id/', async () => ({ complete: true, message: 'Upload complete.' }));
}

// ---------------------------------------------------------- messaging events

const EVENT_FILTERS: Record<string, (e: Row, v: string) => boolean> = {
  source: (e, v) => v.split(',').includes(e.source.type),
  content_type: (e, v) => v.split(',').includes(e.content_type),
  status: (e, v) => e.status === v,
  error_code: (e, v) => e.error?.code === v,
  email_address: (e, v) => e.messages.some((m: Row) => m.email_address === v),
  phone_number: (e, v) => e.messages.some((m: Row) => m.phone_number?.includes(v.replace(/^\+/, ''))),
  case_id: (e, v) => e.case_id === v,
};
const STATUSES = ['in-progress', 'completed', 'not-completed', 'error', 'email-sent', 'email-delivered'];

function registerMessaging(app: FastifyInstance, store: DataStore): void {
  const base = '/a/:domain/api/messaging-event/v1/';
  app.get(base, async (req, reply) =>
    answer(reply, () => {
      const cursor = first(query(req).cursor);
      const q: Query = cursor ? Object.fromEntries(new URLSearchParams(Buffer.from(cursor, 'base64').toString())) : query(req);
      const { last_object_id: seen, limit: asked = 20, ...filters } = q;
      const limit = Math.min(Number(first(asked)), 1000);
      if (!Number.isInteger(limit) || limit <= 0) throw bad(`Invalid limit '${asked}' provided. Please provide a positive integer.`);
      const order = first(q.order_by) ?? 'date_last_activity';
      if (!/^-?date_last_activity$/.test(order)) throw bad(`No matching '${order}' field for ordering`);
      let rows = store.list('messaging_events');
      for (const [key, raw] of Object.entries(filters)) {
        const v = String(first(raw));
        const m = key.match(/^(date|date_last_activity)\.(.*)$/);
        if (m) {
          if (!/^[gl]te?$/.test(m[2])) throw bad(`'${m[2]}' is not a valid type of date range.`);
          rows = rows.filter((e) => inRange(`${e[m[1]]}Z`, m[2], /T/.test(v) && !/Z|[+-]\d\d:?\d\d$/.test(v) ? `${v}Z` : v));
        } else if (key === 'status' && !STATUSES.includes(v)) throw bad(`'${v}' is an invalid value for the 'status' filter`);
        else if (EVENT_FILTERS[key]) rows = rows.filter((e) => EVENT_FILTERS[key](e, v));
      }
      const down = order.startsWith('-');
      rows.sort((a, b) => (down ? -1 : 1) * a.date_last_activity.localeCompare(b.date_last_activity) || a.id - b.id);
      if (seen) rows = rows.slice(rows.findIndex((e) => String(e.id) === seen) + 1);
      const objects = rows.slice(0, limit);
      const last = objects.at(-1);
      const next = last && Buffer.from(String(new URLSearchParams({ ...filters, limit: String(limit), [down ? 'date.lte' : 'date.gte']: last.date, last_object_id: String(last.id) }))).toString('base64');
      return { objects, meta: { limit, next: next ? `${origin(req)}/a/${params(req).domain}/api/messaging-event/v1/?${new URLSearchParams({ cursor: next })}` : null } };
    })
  );
  app.get(`${base}:event_id/`, async (req, reply) =>
    answer(reply, () => {
      const e = store.get('messaging_events', params(req).event_id);
      if (!e) throw missing();
      return e;
    })
  );
}

// --------------------------------------------------------------- OData feeds

const odata = (reply: FastifyReply) => reply.header('OData-Version', '4.0');
const fromPage = (q: Query, all: Row[], dflt = 2000, max = 10000) => {
  const offset = Number(first(q.offset) ?? 0);
  const limit = Math.min(Number(first(q.limit) ?? dflt) || max, max);
  return { value: all.slice(offset, offset + limit), next: offset + limit < all.length ? `?limit=${limit}&offset=${offset + limit}` : undefined };
};

function registerODataFeeds(app: FastifyInstance, store: DataStore): void {
  const rowsOf: Record<string, () => Row[]> = {
    cases: () =>
      store.list('cases', (c) => c.case_type === 'patient').map((c) => ({
        caseid: c.case_id, name: c.properties.case_name, age: c.properties.age ?? '---', village: c.properties.village ?? '---', closed: c.closed ? 'True' : 'False',
        opened_date: c.date_opened, last_modified_date: c.date_modified,
      })),
    forms: () =>
      store.list('forms', (f) => !f.archived && f.form.patient_name !== undefined).map((f) => ({
        formid: f.id, 'form_patient_name': f.form.patient_name, 'form_patient_age': f.form.patient_age ?? '---', received_on: f.received_on, username: f.metadata?.username ?? '---',
      })),
  };
  for (const kind of ['cases', 'forms']) {
    const base = `/a/:domain/api/odata/${kind}/v1/:config_id/`;
    const config = (req: FastifyRequest) => {
      const e = store.get('exports', params(req).config_id);
      if (!e || e.type !== kind.slice(0, -1)) throw missing();
      return `${origin(req)}/a/${params(req).domain}/api/odata/${kind}/v1/${e.id}`;
    };
    app.get(base, async (req, reply) =>
      answer(odata(reply), () => ({ '@odata.context': `${config(req)}/$metadata`, value: [{ name: 'feed', kind: 'EntitySet', url: 'feed' }] }))
    );
    app.get(`${base}feed`, async (req, reply) =>
      answer(odata(reply), () => {
        const at = config(req);
        const { value, next } = fromPage(query(req), rowsOf[kind]());
        return { '@odata.context': `${at}/$metadata#feed`, ...(next ? { '@odata.nextLink': `${at}/feed${next}` } : {}), value };
      })
    );
  }
}

/** The Enterprise Console's reports: one feed each, over every project space of the account. */
function registerEnterprise(app: FastifyInstance, store: DataStore): void {
  const workers = () => store.list('user', (u) => u.is_active);
  const short = (u: Row) => u.username.split('@')[0];
  const at = (iso: string) => iso.replace(/\.\d+Z$/, 'Z');
  const reports: Record<string, (domain: string) => Row[]> = {
    domain: (domain) => [{
      domain, created_on: '2024-02-01T09:00:00Z', num_apps: store.count('application'), num_mobile_users: workers().length, num_web_users: store.count('web_user'),
      num_sms_last_30_days: store.count('messaging_events'), last_form_submission: at(store.list('forms').map((f) => f.received_on).sort().at(-1) ?? ago(1)), num_odata_feeds_used: 2, num_odata_feeds_available: 10,
    }],
    webuser: (domain) => store.list('web_user').map((u) => ({
      email: u.email, name: `${u.first_name} ${u.last_name}`, role: u.role, last_login: at(ago(1)), last_access_date: ago(1).slice(0, 10), status: 'Active User', domain,
    })),
    mobileuser: (domain) => workers().map((u) => ({
      username: short(u), name: `${u.first_name ?? ''} ${u.last_name ?? ''}`.trim(), email: u.email, role: u.role, created_at: at(ago(200)), last_sync: at(ago(0.2)), last_submission: at(ago(0.1)),
      commcare_version: '2.57.1', user_id: u.id, domain,
    })),
    formsubmission: (domain) => store.list('forms').map((f) => ({
      form_id: f.id, form_name: 'Patient Registration App > Patients > Patient Registration', submitted: at(f.received_on), app_name: 'Patient Registration App', username: f.metadata?.username ?? '', domain,
    })),
    odatafeed: (domain) => store.list('exports').map((e) => ({ domain, report_name: e.name, report_rows: e.type === 'case' ? store.count('cases') : store.count('forms') })),
    casemanagement: (domain) => [{ domain, num_applications: store.count('application'), num_surveys_only: 0, num_cases_only: store.count('application'), num_mixed: 0 }],
    dataexportreport: (domain) => store.list('exports').map((e) => ({ domain, name: e.name, export_type: e.type, export_subtype: e.case_type ?? e.xmlns, owner: 'admin@example.com' })),
    commcareversioncompliance: (domain) => [{ mobile_worker: 'clinic02', domain, latest_version_available_at_submission: '2.57.1', version_in_use: '2.55.0' }],
    sms: (domain) => [{ domain, num_sent: store.count('messaging_events'), num_received: 0, num_error: store.list('messaging_events', (e) => e.status === 'error').length }],
    apikeys: () => [{ web_user: 'admin@example.com', api_key_name: 'OpenFn', scope: 'All Project Spaces', expiration_date: at(ago(-90)), created_date: at(ago(275)), last_used_date: at(ago(0.1)) }],
    twofactorauth: (domain) => [{ domain_without_2fa: domain }],
    dataforwarding: (domain) => [{ domain, service_name: 'OpenFn inbox', service_type: 'Forward Forms', last_modified: at(ago(12)) }],
    applicationversioncompliance: (domain) => [{
      mobile_worker: 'clinic02', domain, application: 'Patient Registration App', latest_version_available_when_last_used: '12', version_in_use: '11', last_used: at(ago(3)),
    }],
  };
  for (const [name, rows] of Object.entries(reports)) {
    app.get(`/a/:domain/enterprise/api/v1/${name}/`, async (req, reply) => {
      odata(reply);
      const all = rows(params(req).domain);
      const url = `${origin(req)}/a/${params(req).domain}/enterprise/api/v1/${name}/`;
      const { value, next } = fromPage(query(req), all);
      return { '@odata.context': `${url}schema/#feed`, '@odata.count': all.length, ...(next ? { '@odata.nextLink': url + next } : {}), value };
    });
  }
}

export function registerOtherApis(app: FastifyInstance, store: DataStore): void {
  app.post('/a/:domain/receiver/', async (req, reply) => receive(store, req, reply));
  app.post('/a/:domain/receiver/:app_id/', async (req, reply) => receive(store, req, reply));
  registerUploads(app, store);
  registerMessaging(app, store);
  registerODataFeeds(app, store);
  registerEnterprise(app, store);

  app.get('/a/:domain/apps/api/list_apps/', async (req) => ({
    status: 'success',
    applications: store.list('application').map((a) => ({
      name: a.name, version: a.version, app_id: a.id, download_url: `${origin(req)}/a/${params(req).domain}/apps/api/download_ccz/?app_id=${a.id}`,
    })),
  }));
  app.post('/a/:domain/api/case/custom/:api_id/', async (req, reply) =>
    answer(reply, () => {
      const api = store.get('inbound_apis', params(req).api_id);
      if (!api) throw missing();
      if (!req.body || typeof req.body !== 'object') throw new Refused(400, 'Payload must be valid JSON');
      return inbound(store, params(req).domain, api, req.body);
    })
  );
}
