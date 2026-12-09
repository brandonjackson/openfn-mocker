import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * SurveyCTO. A form-collection server reached over HTTP Basic auth. The adaptor
 * fetches submissions from the v1 form exports (fetchSubmissions: a bare
 * "wide JSON" array from /api/v1/forms/data/wide/json/:formId, or CSV from
 * /api/v1/forms/data/csv/:formId), and manages server datasets under
 * /api/v2/datasets (list / upsertDataset / upsertRecord / uploadCsvRecords).
 * Its http.get/post/request helpers reach any other path, so the read-only
 * v2 lists a job commonly needs (dataset records, form ids, groups, team ids)
 * are served too. `cursor` and `jsonToCSVBuffer` are pure client-side helpers
 * with no endpoint.
 *
 * v2's wide-JSON export (formJsonHandlerV2) is documented POST-only, while
 * fetchSubmissions always sends GET, so no v2 route is registered for it: the
 * adaptor's default apiVersion is v1, which is where the GET lives.
 */

/** SurveyCTO's error envelope: { error: { code, message, responseObject } }. */
function fail(reply: FastifyReply, code: number, message: string) {
  reply.code(code);
  return { error: { code, message, responseObject: null } };
}
const notFound = (reply: FastifyReply, message: string) => fail(reply, 404, message);
const badRequest = (reply: FastifyReply, message: string) => fail(reply, 400, message);
const datasetMissing = (id: string) => `The dataset with ID ${id} was not found. It may have been deleted.`;

/** Timestamps on datasets are second-precision UTC, e.g. 2025-05-21T10:46:56Z. */
const stamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

const recordKey = (datasetId: string, recordId: string) => `${datasetId}/${recordId}`;
const recordsOf = (store: DataStore, datasetId: string) => store.list('records', (r) => r.datasetId === datasetId);
const publicRecord = ({ recordId, values, modifiedAt }: Record<string, any>) => ({ recordId, values, modifiedAt });
/** Dataset fields are text: the API returns every value as a string. */
const stringValues = (row: Record<string, any>) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v == null ? '' : String(v)]));
const withCounts = (store: DataStore, dataset: Record<string, any>): Record<string, any> => ({
  ...dataset,
  totalRecords: recordsOf(store, dataset.id).length,
});

/**
 * Cursor pagination as the v2 list endpoints do it: { total, limit, data,
 * nextCursor }. `limit` must be 1..1000 (default 20 here); `cursor` is the
 * previous page's nextCursor, the key of the last item served. nextCursor is
 * left out on the last page.
 */
function page<T>(
  reply: FastifyReply,
  items: T[],
  q: Record<string, string | undefined>,
  keyOf: (item: T) => string,
) {
  const limit = q.limit === undefined ? 20 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    return badRequest(reply, 'Invalid limit value. Must be between 1 and 1000.');
  }
  let start = 0;
  if (q.cursor) {
    const at = items.findIndex((item) => keyOf(item) === q.cursor);
    if (at < 0) return badRequest(reply, 'Invalid cursor.');
    start = at + 1;
  }
  const data = items.slice(start, start + limit);
  const more = start + limit < items.length;
  return { total: items.length, limit, data, ...(more ? { nextCursor: keyOf(data[data.length - 1]) } : {}) };
}

function toCsv(rows: Record<string, any>[]): string {
  if (!rows.length) return '';
  const columns = Object.keys(rows[0]);
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}

/** A small CSV reader: quoted cells, doubled quotes, CRLF or LF rows. */
function fromCsv(text: string): Record<string, string>[] {
  const table: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      table.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell.length || row.length) (row.push(cell), table.push(row));
  const [header, ...rest] = table.filter((r) => r.some((c) => c.length));
  if (!header) return [];
  return rest.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/** The text of each named part of a multipart/form-data body. */
function multipartParts(body: string, contentType: string): Record<string, string> {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (!boundary) return {};
  const parts: Record<string, string> = {};
  for (const chunk of body.split(`--${boundary}`)) {
    const split = chunk.indexOf('\r\n\r\n');
    if (split < 0) continue;
    const name = /name="([^"]+)"/i.exec(chunk.slice(0, split))?.[1];
    if (name) parts[name] = chunk.slice(split + 4).replace(/\r\n$/, '');
  }
  return parts;
}

const plugin: MockSystemPlugin = {
  name: 'surveycto',
  // SurveyCTO authenticates with HTTP Basic (username/password).
  auth: { required: true, schemes: ['basic'] },
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'basic', userField: 'username', passField: 'password' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'servername', role: 'static', value: 'mockserver' },
      { name: 'username', role: 'username', value: 'user@example.com' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
      // v1 is the adaptor's own default (buildUrl: apiVersion = 'v1') and is
      // the version fetchSubmissions' plain GET is actually documented under;
      // v2 (POST-only for the wide-JSON export, per the vendor's OpenAPI) is
      // where every dataset endpoint lives, so the dataset usage examples
      // override apiVersion mid-job via fn() rather than changing this default.
      { name: 'apiVersion', role: 'static', value: 'v1' },
    ],
  },
  // The adaptor builds https://<servername>.surveycto.com/api/<apiVersion> and
  // never reads a base URL (the `baseUrl` field above is inert), so
  // `pnpm test:usage` aliases the derived host to the mock. See
  // src/systems/types.ts `hostAliases`.
  hostAliases: ['mockserver.surveycto.com'],

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const params = (req: { params: unknown }) => req.params as Record<string, string>;
    const query = (req: { query: unknown }) => (req.query ?? {}) as Record<string, string | undefined>;

    // --- Form exports (v1) --------------------------------------------------
    // fetchSubmissions: the wide-JSON export is a bare array. `?date=` and `?r=`
    // filter by submission date and review status; the mock returns every
    // seeded submission whatever the form id, so a job written for a real
    // form runs against the mock unchanged.
    app.get('/api/v1/forms/data/wide/json/:formId', async () => store.list('submissions'));
    // fetchSubmissions(formId, { format: 'csv' }) asks for the long-format CSV
    // (forms/data/csv/<formId>); the wide-format CSV is its sibling export. The
    // seeded form has no repeat groups, so both carry the same rows.
    const csvExport = async (_req: unknown, reply: FastifyReply) => {
      reply.type('text/csv');
      return toCsv(store.list('submissions'));
    };
    app.get('/api/v1/forms/data/csv/:formId', csvExport);
    app.get('/api/v1/forms/data/wide/csv/:formId', csvExport);

    // --- Forms, groups and teams (v2) ---------------------------------------
    app.get('/api/v2/forms/ids', async () => store.list('forms').map((f) => f.id));
    app.get('/api/v2/teams/ids', async () => store.list('teams').map((t) => t.id));
    app.get('/api/v2/groups', async (req, reply) => page(reply, store.list('groups'), query(req), (g) => String(g.id)));

    // --- Datasets -----------------------------------------------------------
    // list('datasets'): the adaptor pages over a { data, nextCursor } envelope
    // (nextCursor read with `?? null`, so an absent key is as good as a null
    // one). The vendor's CursorPaginatedResponse.nextCursor is typed as a plain
    // (non-nullable) string despite its own description saying "if null, there
    // are no more pages", so the mock omits the key on a last page instead of
    // sending null.
    app.get('/api/v2/datasets', async (req, reply) =>
      page(reply, store.list('datasets').map((d) => withCounts(store, d)), query(req), (d) => d.id),
    );

    // upsertDataset first GETs the dataset by id to decide create vs update
    // (200 -> PUT update, 404 -> POST create).
    app.get('/api/v2/datasets/:datasetId', async (req, reply) => {
      const dataset = store.get('datasets', params(req).datasetId);
      if (!dataset) return notFound(reply, datasetMissing(params(req).datasetId));
      return withCounts(store, dataset);
    });

    // upsertDataset create (collection POST, dataset id comes from the body).
    app.post('/api/v2/datasets', async (req) => {
      const body = (req.body ?? {}) as Record<string, any>;
      const id = String(body.id);
      const now = stamp();
      const dataset = { ...body, id, status: 'READY', version: 1, createdOn: now, modifiedOn: now };
      store.replace('datasets', id, dataset);
      return withCounts(store, dataset);
    });

    // upsertDataset update (item PUT).
    app.put('/api/v2/datasets/:datasetId', async (req) => {
      const id = params(req).datasetId;
      const existing = store.get('datasets', id);
      const now = stamp();
      const dataset = {
        status: 'READY',
        createdOn: existing?.createdOn ?? now,
        ...((req.body ?? {}) as Record<string, any>),
        id,
        version: (existing?.version ?? 0) + 1,
        modifiedOn: now,
      };
      store.replace('datasets', id, dataset);
      return withCounts(store, dataset);
    });

    // --- Dataset records ----------------------------------------------------
    // GET records: cursor-paginated { total, limit, data, nextCursor }, each
    // item { recordId, values, modifiedAt } (the vendor's own example shape).
    app.get('/api/v2/datasets/:datasetId/records', async (req, reply) => {
      const { datasetId } = params(req);
      if (!store.get('datasets', datasetId)) return notFound(reply, datasetMissing(datasetId));
      return page(reply, recordsOf(store, datasetId).map(publicRecord), query(req), (r) => r.recordId);
    });

    // GET record: one row, addressed by ?recordId= (a query parameter so ids
    // with special characters survive).
    app.get('/api/v2/datasets/:datasetId/record', async (req, reply) => {
      const { datasetId } = params(req);
      const recordId = query(req).recordId;
      if (!recordId) return badRequest(reply, 'Missing required parameter: recordId');
      const record = store.get('records', recordKey(datasetId, recordId));
      if (!record) return notFound(reply, `The record with ID ${recordId} was not found in dataset ${datasetId}.`);
      return publicRecord(record);
    });

    // upsertRecord: PATCH a single row. The adaptor sends the field map as the
    // body and the row id as ?recordId= (taken from the body's `id`).
    app.patch('/api/v2/datasets/:datasetId/record', async (req) => {
      const { datasetId } = params(req);
      const body = (req.body ?? {}) as Record<string, any>;
      const recordId = String(query(req).recordId ?? body.id ?? `${datasetId}-row`);
      store.replace('records', recordKey(datasetId, recordId), {
        datasetId,
        recordId,
        values: stringValues(body),
        modifiedAt: new Date().toISOString(),
      });
      return { successful: true };
    });

    // uploadCsvRecords: multipart upload of a `file` part (the CSV) and an
    // optional `metadata` JSON part ({ uploadMode: append | clear | merge,
    // joiningField }). Only the metadata part selects the mode; anything else
    // appends, as on the real server.
    app.post('/api/v2/datasets/:datasetId/records/upload', async (req, reply) => {
      const { datasetId } = params(req);
      const dataset = store.get('datasets', datasetId);
      if (!dataset) return notFound(reply, datasetMissing(datasetId));
      const parts = multipartParts(String(req.body ?? ''), String(req.headers['content-type'] ?? ''));
      let metadata: Record<string, any> = {};
      try {
        metadata = parts.metadata ? JSON.parse(parts.metadata) : {};
      } catch {
        return badRequest(reply, 'The metadata part is not valid JSON.');
      }
      const mode = metadata.uploadMode ?? 'append';
      if (mode === 'merge' && !metadata.joiningField) {
        return badRequest(reply, 'Please specify the unique field to use for merging.');
      }
      const rows = fromCsv(parts.file ?? '');
      if (mode === 'clear') for (const r of recordsOf(store, datasetId)) store.destroy('records', recordKey(datasetId, r.recordId));
      const idField = mode === 'merge' ? String(metadata.joiningField) : dataset.uniqueRecordField ?? 'id';
      const base = recordsOf(store, datasetId).length;
      rows.forEach((values, i) => {
        const recordId = values[idField] ? String(values[idField]) : `row-${base + i + 1}`;
        store.replace('records', recordKey(datasetId, recordId), {
          datasetId,
          recordId,
          values,
          modifiedAt: new Date().toISOString(),
        });
      });
      return { successful: true, rowsUpdated: rows.length };
    });
  },

  seed,
};

export default plugin;
