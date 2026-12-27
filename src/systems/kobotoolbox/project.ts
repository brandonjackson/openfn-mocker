import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import { exampleXlsx } from '../shared/attachments.js';
import {
  LABELS, PERMISSIONS, assetUrl, assignPermission, koboUid, logHistory, removePermission, stableUid, versionId,
} from './seed.js';

/**
 * The project-level half of KPI's /api/v2: review (validation statuses), REST
 * Services (hooks and their logs), exports, sharing, form media, versions and
 * history. Everything was read from kobotoolbox/kpi at a067b37; the serializer
 * or view behind a shape is named where the shape is surprising.
 */

type Rec = Record<string, any>;

interface Ctx {
  port: number;
  shape: (asset: Rec) => Rec;
  matches: (submission: Rec, query: any) => boolean;
}

const NOT_FOUND = { detail: 'Not found.' };

const VALIDATION_LABELS: Record<string, string> = {
  validation_status_approved: 'Approved',
  validation_status_not_approved: 'Not Approved',
  validation_status_on_hold: 'On Hold',
};

const HOOK_STATUS = { failed: 0, pending: 1, success: 2, processing: 3 } as const;
const HOOK_STATUS_NAME = Object.fromEntries(Object.entries(HOOK_STATUS).map(([k, v]) => [v, k]));

const REQUIRED_EXPORT_SETTINGS = [
  'fields_from_all_versions', 'group_sep', 'hierarchy_in_labels', 'lang', 'multiple_select', 'type',
];
const EXPORT_TYPES = ['csv', 'geojson', 'kml', 'spss_labels', 'xls'];
const MULTIPLE_SELECTS = ['both', 'summary', 'details'];

const params = (req: FastifyRequest): Record<string, string> => req.params as Record<string, string>;
const bodyOf = (req: FastifyRequest): Rec =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Rec) : {};
const queryOf = (req: FastifyRequest): Record<string, string | undefined> => (req.query ?? {}) as Record<string, string | undefined>;
const caller = (req: FastifyRequest): string => (req as any).mockAuth?.username ?? 'apiuser';

function fail(reply: FastifyReply, status: number, body: unknown): unknown {
  reply.code(status);
  return body;
}

/** DRF LimitOffsetPagination as KPI configures it: `start` (or `offset`) and `limit`, 100 by default. */
export function drfPage(req: FastifyRequest, port: number, items: unknown[]): Rec {
  const q = queryOf(req);
  const int = (v: string | undefined, fallback: number): number => {
    const n = parseInt(v ?? '', 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const start = int(q.start ?? q.offset, 0);
  const limit = int(q.limit, 100) || 100;
  const link = (at: number): string => {
    const u = new URL(req.url, `http://localhost:${port}`);
    u.searchParams.delete('offset');
    u.searchParams.set('limit', String(limit));
    u.searchParams.set('start', String(at));
    return u.toString();
  };
  return {
    count: items.length,
    next: start + limit < items.length ? link(start + limit) : null,
    previous: start > 0 ? link(Math.max(0, start - limit)) : null,
    results: items.slice(start, start + limit),
  };
}

/** KoboToolbox CSV: semicolon-separated, every value quoted, headed by question names. */
export function submissionsCsv(asset: Rec, submissions: Rec[], fields?: string[]): string {
  const questions = ((asset.content?.survey ?? []) as Rec[]).map((r) => String(r.$xpath ?? r.name));
  const meta = ['_id', '_uuid', '_submission_time', '_validation_status', '_status', '_submitted_by', '__version__', '_index'];
  const all = [...new Set([...questions, ...meta])];
  const columns = fields?.length ? all.filter((c) => fields.includes(c)) : all;
  const cell = (s: Rec, c: string, i: number): string => {
    const v = c === '_index' ? i + 1 : c === '_validation_status' ? s[c]?.uid ?? '' : s[c] ?? '';
    return `"${String(v).replace(/"/g, '""')}"`;
  };
  return [columns.map((c) => `"${c}"`).join(';'), ...submissions.map((s, i) => columns.map((c) => cell(s, c, i)).join(';'))]
    .join('\n')
    .concat('\n');
}

export function registerProjectRoutes(app: FastifyInstance, store: DataStore, ctx: Ctx): void {
  const { port, shape, matches } = ctx;
  const A = '/api/v2/assets/:uid';
  const origin = `http://localhost:${port}`;
  const now = (): string => new Date().toISOString();

  const submissionsOf = (uid: string): Rec[] => store.list('submissions', (s) => s._xform_id_string === uid);

  /** By primary key, or by root uuid, as `_get_submission_by_id_or_root_uuid` does. */
  const submission = (uid: string, id: string): Rec | undefined =>
    submissionsOf(uid).find((s) => String(s._id) === id || String(s['meta/rootUuid']).replace(/^uuid:/, '') === id);

  /**
   * DataBulkActionsValidator: everything sits in `payload`, which selects
   * submissions by `submission_ids`, by `query`, or all of them with
   * `confirm: true`. One id that is not in the project refuses the whole batch.
   */
  const selected = (req: FastifyRequest, uid: string): { rows: Rec[]; payload: Rec } | { error: unknown } => {
    const payload = bodyOf(req).payload;
    if (!payload || typeof payload !== 'object') return { error: { payload: ['This field is required.'] } };
    const all = submissionsOf(uid);
    if (payload.submission_ids !== undefined) {
      const ids = [...new Set((payload.submission_ids as unknown[]).map(Number))];
      if (ids.some((n) => !Number.isInteger(n))) return { error: { payload: ['`submission_ids` must only contain integer values'] } };
      if (!ids.length) return { error: { payload: ['`submission_ids` must contain at least one value'] } };
      const rows = all.filter((s) => ids.includes(s._id));
      if (rows.length !== ids.length) return { error: { detail: 'One or more submission ids are invalid' } };
      return { rows, payload };
    }
    if (payload.query !== undefined) return { rows: all.filter((s) => matches(s, payload.query)), payload };
    if (payload.confirm !== true) return { error: { payload: ['Confirmation is required'] } };
    return { rows: all, payload };
  };

  const assetOr404 = (req: FastifyRequest, reply: FastifyReply): Rec | undefined => {
    const asset = store.get('assets', params(req).uid);
    if (!asset) reply.code(404);
    return asset;
  };

  /** A record of `collection` that belongs to the asset in the path. */
  const child = (req: FastifyRequest, reply: FastifyReply, collection: string, key: string): Rec | undefined => {
    const p = params(req);
    const row = store.get(collection, p[key]);
    if (row && row.asset === p.uid) return row;
    reply.code(404);
    return undefined;
  };

  const children = (collection: string, uid: string): Rec[] => store.list(collection, (r) => r.asset === uid);

  // --- validation status ----------------------------------------------------

  // get_validation_status() stamps an integer epoch in seconds, not a date.
  const validation = (uid: string, by: string): Rec => ({
    timestamp: Math.floor(Date.now() / 1000), uid, by_whom: by, label: VALIDATION_LABELS[uid],
  });

  app.get(`${A}/data/:id/validation_status/`, async (req, reply) => {
    const sub = submission(params(req).uid, params(req).id);
    return sub ? sub._validation_status ?? {} : fail(reply, 404, NOT_FOUND);
  });

  app.patch(`${A}/data/:id/validation_status/`, async (req, reply) => {
    const sub = submission(params(req).uid, params(req).id);
    if (!sub) return fail(reply, 404, NOT_FOUND);
    // The key is literally `validation_status.uid`, dot included.
    const status = bodyOf(req)['validation_status.uid'];
    if (!VALIDATION_LABELS[status]) return fail(reply, 400, { detail: `Invalid validation status: \`${status}\`` });
    const next = validation(status, caller(req));
    store.update('submissions', String(sub._id), { _validation_status: next, _date_modified: now() });
    return next;
  });

  app.delete(`${A}/data/:id/validation_status/`, async (req, reply) => {
    const sub = submission(params(req).uid, params(req).id);
    if (!sub) return fail(reply, 404, NOT_FOUND);
    store.update('submissions', String(sub._id), { _validation_status: {}, _date_modified: now() });
    return fail(reply, 204, null);
  });

  app.patch(`${A}/data/validation_statuses/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const sel = selected(req, params(req).uid);
    if ('error' in sel) return fail(reply, 400, sel.error);
    const status = sel.payload['validation_status.uid'];
    if (!VALIDATION_LABELS[status]) return fail(reply, 400, { payload: ['Invalid `validation_status.uid`'] });
    for (const s of sel.rows) {
      store.update('submissions', String(s._id), { _validation_status: validation(status, caller(req)), _date_modified: now() });
    }
    return { detail: `${sel.rows.length} submissions have been updated` };
  });

  app.delete(`${A}/data/validation_statuses/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const sel = selected(req, params(req).uid);
    if ('error' in sel) return fail(reply, 400, sel.error);
    for (const s of sel.rows) store.update('submissions', String(s._id), { _validation_status: {}, _date_modified: now() });
    return fail(reply, 204, null);
  });

  app.delete(`${A}/data/bulk/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const { uid } = params(req);
    const sel = selected(req, uid);
    if ('error' in sel) return fail(reply, 400, sel.error);
    for (const s of sel.rows) {
      store.destroy('submissions', String(s._id));
      logHistory(store, uid, caller(req), 'delete-submission', {
        submission: { root_uuid: String(s['meta/rootUuid']).replace(/^uuid:/, ''), submitted_by: s._submitted_by },
      });
    }
    return { detail: `${sel.rows.length} submissions have been deleted` };
  });

  for (const mode of ['view', 'edit'] as const) {
    app.get(`${A}/data/:id/enketo/${mode}/`, async (req, reply) => {
      const { uid, id } = params(req);
      const sub = submission(uid, id);
      if (!sub) return fail(reply, 404, NOT_FOUND);
      return {
        url: `https://ee.kobotoolbox.org/${mode}/${versionId(`ee-${uid}`).slice(1, 9)}?instance_id=${sub._uuid}`,
        version: sub.__version__,
      };
    });
  }

  // AssetCountsSerializer answers one flat object, not the paginated list the schema shows.
  app.get(`${A}/counts/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset?.has_deployment) return fail(reply, 404, NOT_FOUND);
    const days = Number(queryOf(req).days ?? 30);
    if (!Number.isInteger(days)) return fail(reply, 400, ['`days` parameter must be an integer']);
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const daily: Record<string, number> = {};
    const all = submissionsOf(asset.uid);
    for (const day of all.map((s) => String(s._submission_time).slice(0, 10)).sort()) {
      if (day >= since) daily[day] = (daily[day] ?? 0) + 1;
    }
    return { daily_submission_counts: daily, total_submission_count: all.length };
  });

  // --- form content and versions -------------------------------------------

  app.get(`${A}/content/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset) return NOT_FOUND;
    return { kind: 'asset.content', uid_asset: asset.uid, data: { survey: [], settings: {}, ...asset.content } };
  });

  /** Newest first. Deployed versions are numbered 1, 2, ...; drafts after them 1.1, 1.2, ... */
  const versions = (uid: string): Rec[] => {
    let major = 0;
    let minor = 0;
    return children('versions', uid)
      .map((v) => {
        if (v.deployed) [major, minor] = [major + 1, 0];
        else minor += 1;
        return {
          uid: v.uid,
          url: `${assetUrl(port, uid)}versions/${v.uid}/`,
          content_hash: v.content_hash,
          date_deployed: v.deployed ? v.date_modified : false,
          date_modified: v.date_modified,
          version_number: v.deployed ? `${major}` : `${major}.${minor}`,
          content: v.content,
        };
      })
      .reverse();
  };

  app.get(`${A}/versions/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return drfPage(req, port, versions(params(req).uid).map(({ content, ...row }) => row));
  });
  app.get(`${A}/versions/:version/`, async (req, reply) => {
    const { uid, version } = params(req);
    // AssetVersionSerializer: `version_id`, and no uid, url or version_number.
    const v = versions(uid).find((x) => x.uid === version);
    if (!v) return fail(reply, 404, NOT_FOUND);
    return { version_id: v.uid, date_deployed: v.date_deployed, date_modified: v.date_modified, content_hash: v.content_hash, content: v.content };
  });

  // --- exports ---------------------------------------------------------------

  const settingsError = (s: Rec): string | undefined => {
    const missing = REQUIRED_EXPORT_SETTINGS.filter((k) => !(k in s));
    if (missing.length) return `must contain all the following required keys: ${REQUIRED_EXPORT_SETTINGS.map((k) => `"${k}"`).join(', ')}`;
    if (!EXPORT_TYPES.includes(s.type)) return `\`type\` must be either ${EXPORT_TYPES.map((k) => `"${k}"`).join(', ')}`;
    if (!MULTIPLE_SELECTS.includes(s.multiple_select)) return `\`multiple_select\` must be either ${MULTIPLE_SELECTS.map((k) => `"${k}"`).join(', ')}`;
    return undefined;
  };

  const exportRows = (uid: string, s: Rec): Rec[] =>
    submissionsOf(uid)
      .filter((r) => !s.submission_ids?.length || s.submission_ids.includes(r._id))
      .filter((r) => matches(r, s.query));

  /** What the finished file is served from; KPI's own is a private-media link too. */
  const resultUrl = (e: Rec): string => `${origin}/private-media/${e.user}/exports/${e.uid}.${e.data.type === 'xls' ? 'xlsx' : e.data.type}`;

  const exportView = (e: Rec): Rec => ({
    url: `${assetUrl(port, e.asset)}exports/${e.uid}/`,
    status: e.status,
    messages: {},
    uid: e.uid,
    date_created: e.date_created,
    last_submission_time: e.status === 'complete' ? e.last_submission_time : null,
    result: e.status === 'complete' ? resultUrl(e) : null,
    data: e.data,
  });

  app.get(`${A}/exports/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return drfPage(req, port, children('exports', params(req).uid).reverse().map(exportView));
  });

  // The export runs in the background: 201 says `created`, the next read `complete`.
  app.post(`${A}/exports/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset) return NOT_FOUND;
    const { uid } = params(req);
    const body = bodyOf(req);
    const error = settingsError(body);
    if (error) return fail(reply, 400, { export_settings: error });
    if (!asset.has_deployment) return fail(reply, 400, { source: 'The asset must be deployed.' });
    const id = koboUid('e');
    const last = submissionsOf(uid).map((s) => s._submission_time).sort().pop() ?? null;
    const row = {
      uid: id, asset: uid, user: caller(req), status: 'created', date_created: now(), last_submission_time: last,
      data: { ...body, source: assetUrl(port, uid) } as Rec,
      file: submissionsCsv(asset, exportRows(uid, body), body.fields),
    };
    store.create('exports', id, row);
    logHistory(store, uid, caller(req), 'export', {});
    const created = exportView(row);
    store.update('exports', id, { status: 'complete', data: { ...row.data, processing_time_seconds: 0.4 } });
    return fail(reply, 201, created);
  });

  app.get(`${A}/exports/:export/`, async (req, reply) => {
    const e = child(req, reply, 'exports', 'export');
    return e ? exportView(e) : NOT_FOUND;
  });
  app.delete(`${A}/exports/:export/`, async (req, reply) => {
    const e = child(req, reply, 'exports', 'export');
    if (!e) return NOT_FOUND;
    store.destroy('exports', e.uid);
    return fail(reply, 204, null);
  });

  const settingView = (s: Rec): Rec => {
    const url = `${assetUrl(port, s.asset)}export-settings/${s.uid}/`;
    return {
      uid: s.uid, url, data_url_csv: `${url.slice(0, -1)}/data.csv`, data_url_xlsx: `${url.slice(0, -1)}/data.xlsx`,
      name: s.name, date_modified: s.date_modified, export_settings: s.export_settings,
    };
  };

  app.get(`${A}/export-settings/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return drfPage(req, port, children('export_settings', params(req).uid).map(settingView));
  });
  app.post(`${A}/export-settings/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const { name, export_settings: settings } = bodyOf(req);
    if (typeof name !== 'string') return fail(reply, 400, { name: ['This field is required.'] });
    const error = settingsError(settings ?? {});
    if (error) return fail(reply, 400, { export_settings: [`\`export_settings\` ${error}`] });
    const uid = koboUid('es');
    const row = store.create('export_settings', uid, { uid, asset: params(req).uid, name, export_settings: settings, date_modified: now() });
    return fail(reply, 201, settingView(row));
  });
  app.get(`${A}/export-settings/:setting/`, async (req, reply) => {
    const s = child(req, reply, 'export_settings', 'setting');
    return s ? settingView(s) : NOT_FOUND;
  });
  app.patch(`${A}/export-settings/:setting/`, async (req, reply) => {
    const s = child(req, reply, 'export_settings', 'setting');
    if (!s) return NOT_FOUND;
    const { name = s.name, export_settings: settings = s.export_settings } = bodyOf(req);
    const error = settingsError(settings);
    if (error) return fail(reply, 400, { export_settings: [`\`export_settings\` ${error}`] });
    return settingView(store.update('export_settings', s.uid, { name, export_settings: settings, date_modified: now() })!);
  });
  app.delete(`${A}/export-settings/:setting/`, async (req, reply) => {
    const s = child(req, reply, 'export_settings', 'setting');
    if (!s) return NOT_FOUND;
    store.destroy('export_settings', s.uid);
    return fail(reply, 204, null);
  });

  // The synchronous export. KPI redirects to the generated file.
  app.get(`${A}/export-settings/:setting/data/`, async (req, reply) => {
    const s = child(req, reply, 'export_settings', 'setting');
    if (!s) return NOT_FOUND;
    const format = queryOf(req).format ?? '';
    if (!['csv', 'xlsx'].includes(format)) return fail(reply, 400, ['Only the following formats are available: csv, xlsx']);
    const user = store.get('assets', s.asset)?.owner__username;
    return reply.redirect(`${origin}/private-media/${user}/exports/${s.uid}.${format}`, 302);
  });

  app.get('/private-media/:user/exports/:file', async (req, reply) => {
    const [id, ext] = params(req).file.split('.');
    const task = store.get('exports', id);
    const setting = store.get('export_settings', id);
    const row = task ?? setting;
    if (!row) return fail(reply, 404, NOT_FOUND);
    // A real, if generic, workbook: the mock does not build spreadsheets.
    if (ext === 'xlsx') return reply.type(exampleXlsx.mimeType).send(exampleXlsx.bytes());
    const recipe = task ? task.data : setting!.export_settings;
    const csv = task?.file ?? submissionsCsv(store.get('assets', row.asset) ?? {}, exportRows(row.asset, recipe), recipe.fields);
    return reply.type('text/csv').send(csv);
  });

  // --- REST Services ---------------------------------------------------------

  const hookView = (h: Rec): Rec => {
    const logs = store.list('hook_logs', (l) => l.hook === h.uid);
    const count = (...of: number[]): number => logs.filter((l) => of.includes(l.status)).length;
    const url = `${assetUrl(port, h.asset)}hooks/${h.uid}/`;
    const { asset, uid, date_created, ...own } = h;
    return {
      ...own, asset: store.list('assets').findIndex((a) => a.uid === asset) + 1, uid, url, logs_url: `${url}logs/`,
      success_count: count(HOOK_STATUS.success), failed_count: count(HOOK_STATUS.failed),
      pending_count: count(HOOK_STATUS.pending, HOOK_STATUS.processing),
    };
  };
  const HOOK_FIELDS = ['active', 'auth_level', 'email_notification', 'endpoint', 'export_type', 'name', 'payload_template', 'settings', 'subset_fields'];
  const hookInput = (body: Rec): Rec => Object.fromEntries(Object.entries(body).filter(([k]) => HOOK_FIELDS.includes(k)));
  const hookError = (h: Rec): Rec | undefined => {
    for (const k of ['name', 'endpoint']) if (!h[k]) return { [k]: ['This field is required.'] };
    if (!String(h.endpoint).startsWith('http')) return { endpoint: ['Invalid scheme'] };
    if (String(h.endpoint).startsWith('http:')) return { endpoint: ['Unsecured endpoint is not allowed'] };
    if (h.payload_template) {
      if (h.export_type !== 'json') return { payload_template: 'Can be used only with JSON submission format' };
      try {
        JSON.parse(String(h.payload_template).replaceAll('%SUBMISSION%', '{}'));
      } catch {
        return { payload_template: ['Invalid JSON'] };
      }
    }
    return undefined;
  };
  const hookAudit = (h: Rec): Rec => ({ hook: { uid: h.uid, active: h.active, endpoint: h.endpoint } });

  app.get(`${A}/hooks/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return drfPage(req, port, children('hooks', params(req).uid).map(hookView));
  });
  app.post(`${A}/hooks/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const uid = koboUid('h');
    const hook: Rec = {
      active: true, auth_level: 'no_auth', email_notification: true, export_type: 'json', payload_template: null,
      settings: {}, subset_fields: [], ...hookInput(bodyOf(req)), uid, asset: params(req).uid, date_modified: now(),
    };
    const error = hookError(hook);
    if (error) return fail(reply, 400, error);
    store.create('hooks', uid, hook);
    logHistory(store, hook.asset, caller(req), 'register-service', hookAudit(hook));
    return fail(reply, 201, hookView(hook));
  });
  app.get(`${A}/hooks/:hook/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    return h ? hookView(h) : NOT_FOUND;
  });
  app.patch(`${A}/hooks/:hook/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    if (!h) return NOT_FOUND;
    const next = { ...h, ...hookInput(bodyOf(req)), date_modified: now() };
    const error = hookError(next);
    if (error) return fail(reply, 400, error);
    store.replace('hooks', h.uid, next);
    logHistory(store, h.asset, caller(req), 'modify-service', hookAudit(next));
    return hookView(next);
  });
  app.delete(`${A}/hooks/:hook/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    if (!h) return NOT_FOUND;
    for (const l of store.list('hook_logs', (x) => x.hook === h.uid)) store.destroy('hook_logs', l.uid);
    store.destroy('hooks', h.uid);
    logHistory(store, h.asset, caller(req), 'delete-service', hookAudit(h));
    return fail(reply, 204, null);
  });

  const logView = (h: Rec, l: Rec): Rec => ({
    url: `${assetUrl(port, h.asset)}hooks/${h.uid}/logs/${l.uid}/`,
    uid: l.uid, submission_id: l.submission_id, tries: l.tries, status: l.status, status_str: HOOK_STATUS_NAME[l.status],
    status_code: l.status_code, message: l.message, date_modified: l.date_modified,
  });
  const hookLogs = (h: Rec): Rec[] => store.list('hook_logs', (l) => l.hook === h.uid);

  app.get(`${A}/hooks/:hook/logs/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    if (!h) return NOT_FOUND;
    const { status, start_date: from, end_date: to } = queryOf(req);
    const at = (l: Rec): number => Date.parse(l.date_modified);
    const rows = hookLogs(h)
      .filter((l) => status === undefined || String(l.status) === status)
      .filter((l) => !from || at(l) >= Date.parse(from))
      .filter((l) => !to || at(l) < Date.parse(to));
    return drfPage(req, port, rows.map((l) => logView(h, l)));
  });
  app.get(`${A}/hooks/:hook/logs/:log/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    const l = h && hookLogs(h).find((x) => x.uid === params(req).log);
    return h && l ? logView(h, l) : fail(reply, 404, NOT_FOUND);
  });

  /** The mock has nowhere to send a retry, so every one is accepted by the remote end. */
  const delivered = (l: Rec): Rec => ({
    status: HOOK_STATUS.success, status_code: 200, message: 'OK', tries: l.tries + 1, date_modified: now(),
  });

  app.patch(`${A}/hooks/:hook/logs/:log/retry/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    const l = h && hookLogs(h).find((x) => x.uid === params(req).log);
    if (!h || !l) return fail(reply, 404, NOT_FOUND);
    if (!h.active || l.status !== HOOK_STATUS.failed) {
      return fail(reply, 400, { detail: 'Data is being or has already been processed', status_code: null });
    }
    const next = store.update('hook_logs', l.uid, delivered(l))!;
    return { detail: next.message, status_code: next.status_code };
  });
  app.patch(`${A}/hooks/:hook/retry/`, async (req, reply) => {
    const h = child(req, reply, 'hooks', 'hook');
    if (!h) return NOT_FOUND;
    if (!h.active) return fail(reply, 400, { detail: 'Cannot retry on disabled hooks' });
    const failed = hookLogs(h).filter((l) => l.status === HOOK_STATUS.failed);
    if (!failed.length) return fail(reply, 304, null);
    for (const l of failed) store.update('hook_logs', l.uid, delivered(l));
    return { detail: 'Task successfully scheduled', pending_uids: failed.map((l) => l.uid) };
  });

  // --- sharing ----------------------------------------------------------------

  const permissionUrl = (codename: string): string => `${origin}/api/v2/permissions/${codename}/`;
  const userUrl = (username: string): string => `${origin}/api/v2/users/${username}/`;
  const lastSegment = (url: unknown): string => String(url ?? '').replace(/\/+$/, '').split('/').pop() ?? '';

  const assignmentView = (a: Rec): Rec => ({
    url: `${assetUrl(port, a.asset)}permission-assignments/${a.uid}/`,
    user: userUrl(a.username),
    permission: permissionUrl(a.codename),
    ...(a.partial_permissions ? { partial_permissions: a.partial_permissions } : {}),
    label: LABELS[a.codename],
  });

  /** Validate one `{ user, permission }` (both hyperlinks) and apply it, implied permissions included. */
  const assignmentError = (asset: Rec, body: Rec): Rec | undefined => {
    for (const k of ['user', 'permission']) if (!body[k]) return { [k]: ['This field is required.'] };
    const username = lastSegment(body.user);
    const codename = lastSegment(body.permission);
    if (!store.get('users', username)) return { user: ['Invalid hyperlink - Object does not exist.'] };
    if (!PERMISSIONS.some((p) => p.codename === codename)) return { permission: ['Invalid hyperlink - Object does not exist.'] };
    if (codename === 'discover_asset' || codename === 'delete_asset') {
      return { permission: [`${codename} cannot be assigned explicitly to Asset objects of this type.`] };
    }
    if (username === asset.owner__username) return { user: "Owner's permissions cannot be assigned explicitly" };
    if (codename === 'partial_submissions' && !body.partial_permissions?.length) {
      return { partial_permissions: "This field is required for the 'partial_submissions' permission" };
    }
    return undefined;
  };
  const assign = (asset: Rec, body: Rec): Rec =>
    assignPermission(store, asset.uid, lastSegment(body.user), lastSegment(body.permission), body.partial_permissions);

  app.get(`${A}/permission-assignments/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return children('permission_assignments', params(req).uid).map(assignmentView);
  });
  app.post(`${A}/permission-assignments/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset) return NOT_FOUND;
    const body = bodyOf(req);
    const error = assignmentError(asset, body);
    if (error) return fail(reply, 400, error);
    const row = assign(asset, body);
    logHistory(store, asset.uid, caller(req), 'modify-user-permissions', {
      permissions: { username: row.username, added: [row.codename], removed: [] },
    });
    return fail(reply, 201, assignmentView(row));
  });

  // The list posted becomes the whole list: anyone it leaves out loses access, the owner excepted.
  app.post(`${A}/permission-assignments/bulk/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset) return NOT_FOUND;
    const wanted = Array.isArray(req.body) ? (req.body as Rec[]) : [];
    for (const w of wanted) {
      if (lastSegment(w.user) === asset.owner__username) continue;
      const error = assignmentError(asset, w);
      if (error) return fail(reply, 400, { assignments: [error] });
    }
    for (const a of children('permission_assignments', asset.uid)) {
      if (a.username !== asset.owner__username) store.destroy('permission_assignments', a.uid);
    }
    for (const w of wanted) if (lastSegment(w.user) !== asset.owner__username) assign(asset, w);
    logHistory(store, asset.uid, caller(req), 'modify-user-permissions', {});
    return children('permission_assignments', asset.uid).map(assignmentView);
  });
  app.delete(`${A}/permission-assignments/bulk/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    if (!asset) return NOT_FOUND;
    const { username } = bodyOf(req);
    if (!username) return fail(reply, 400, { username: 'This field is required' });
    if (username === asset.owner__username) return fail(reply, 409, { detail: "Owner's permissions cannot be deleted" });
    for (const a of children('permission_assignments', asset.uid)) {
      if (a.username === username) store.destroy('permission_assignments', a.uid);
    }
    return fail(reply, 204, null);
  });
  app.patch(`${A}/permission-assignments/clone/`, async (req, reply) => {
    const asset = assetOr404(req, reply);
    const source = store.get('assets', bodyOf(req).clone_from);
    if (!asset || !source) return fail(reply, 404, NOT_FOUND);
    for (const a of children('permission_assignments', asset.uid)) {
      if (a.username !== asset.owner__username) store.destroy('permission_assignments', a.uid);
    }
    for (const a of children('permission_assignments', source.uid)) {
      if (a.username !== asset.owner__username) assignPermission(store, asset.uid, a.username, a.codename, a.partial_permissions);
    }
    logHistory(store, asset.uid, caller(req), 'clone-permissions', { cloned_from: source.uid });
    return children('permission_assignments', asset.uid).map(assignmentView);
  });
  app.get(`${A}/permission-assignments/:assignment/`, async (req, reply) => {
    const a = child(req, reply, 'permission_assignments', 'assignment');
    return a ? assignmentView(a) : NOT_FOUND;
  });
  app.delete(`${A}/permission-assignments/:assignment/`, async (req, reply) => {
    const a = child(req, reply, 'permission_assignments', 'assignment');
    if (!a) return NOT_FOUND;
    if (a.username === store.get('assets', a.asset)?.owner__username) {
      return fail(reply, 409, { detail: "Owner's permissions cannot be deleted" });
    }
    removePermission(store, a.asset, a.username, a.codename);
    return fail(reply, 204, null);
  });

  const permissionView = (p: (typeof PERMISSIONS)[number]): Rec => ({
    url: permissionUrl(p.codename), codename: p.codename, implied: p.implied.map(permissionUrl),
    contradictory: p.contradictory.map(permissionUrl), name: p.name,
  });
  app.get('/api/v2/permissions/', async (req) => drfPage(req, port, PERMISSIONS.map(permissionView)));
  app.get('/api/v2/permissions/:codename/', async (req, reply) => {
    const p = PERMISSIONS.find((x) => x.codename === params(req).codename);
    return p ? permissionView(p) : fail(reply, 404, NOT_FOUND);
  });
  app.get('/api/v2/users/:username/', async (req, reply) => {
    const u = store.get('users', params(req).username);
    if (!u) return fail(reply, 404, NOT_FOUND);
    return {
      url: userUrl(u.username), username: u.username, date_joined: u.date_joined,
      public_collection_subscribers_count: 0, public_collections_count: 0,
    };
  });

  // --- media files --------------------------------------------------------------

  const fileView = (f: Rec): Rec => ({
    uid: f.uid, url: `${assetUrl(port, f.asset)}files/${f.uid}/`, asset: assetUrl(port, f.asset), user: userUrl(f.username),
    user__username: f.username, file_type: f.file_type, description: f.description, date_created: f.date_created,
    content: `${assetUrl(port, f.asset)}files/${f.uid}/content/`, metadata: f.metadata,
  });

  app.get(`${A}/files/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const { file_type: type } = queryOf(req);
    return drfPage(req, port, children('asset_files', params(req).uid).filter((f) => !type || f.file_type === type).map(fileView));
  });
  app.post(`${A}/files/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    const { uid: asset } = params(req);
    const body = bodyOf(req);
    for (const k of ['file_type', 'description']) if (!body[k]) return fail(reply, 400, { [k]: ['This field is required.'] });
    if (!['map_layer', 'form_media'].includes(body.file_type)) return fail(reply, 400, { file_type: [`"${body.file_type}" is not a valid choice.`] });
    let metadata: Rec;
    try {
      metadata = typeof body.metadata === 'string' ? JSON.parse(body.metadata) : { ...body.metadata };
    } catch {
      return fail(reply, 400, { metadata: 'JSON is invalid' });
    }
    const encoded = String(body.base64Encoded ?? '');
    const redirect = metadata.redirect_url;
    if (!encoded && !redirect) return fail(reply, 400, { detail: 'No files have been submitted' });
    // KPI cuts the payload after the `base64,` of a data URL, and refuses a bare string.
    if (encoded && !encoded.includes('base64')) return fail(reply, 400, { base64Encoded: 'Invalid content' });
    const filename = metadata.filename ?? (redirect ? lastSegment(redirect) : undefined);
    if (!filename) return fail(reply, 400, { metadata: '`filename` is required' });
    if (children('asset_files', asset).some((f) => f.metadata.filename === filename)) {
      return fail(reply, 400, { [encoded ? 'base64Encoded' : 'metadata']: 'File already exists' });
    }
    const base64 = encoded.slice(encoded.indexOf('base64') + 7);
    const mimetype = /^data:([^;]+);/.exec(encoded)?.[1] ?? 'application/octet-stream';
    const uid = koboUid('af');
    const row = store.create('asset_files', uid, {
      uid, asset, username: caller(req), file_type: body.file_type, description: body.description, date_created: now(), base64,
      metadata: {
        ...metadata, filename, mimetype,
        hash: `md5:${createHash('md5').update(redirect ? String(redirect) : Buffer.from(base64, 'base64')).digest('hex')}`,
      },
    });
    logHistory(store, asset, caller(req), 'add-media', { 'asset-files': { uid, filename } });
    return fail(reply, 201, fileView(row));
  });
  app.get(`${A}/files/:file/`, async (req, reply) => {
    const f = child(req, reply, 'asset_files', 'file');
    return f ? fileView(f) : NOT_FOUND;
  });
  app.get(`${A}/files/:file/content/`, async (req, reply) => {
    const f = child(req, reply, 'asset_files', 'file');
    if (!f) return NOT_FOUND;
    if (f.metadata.redirect_url) return reply.redirect(f.metadata.redirect_url, 302);
    return reply.type(f.metadata.mimetype).send(Buffer.from(f.base64, 'base64'));
  });
  app.delete(`${A}/files/:file/`, async (req, reply) => {
    const f = child(req, reply, 'asset_files', 'file');
    if (!f) return NOT_FOUND;
    store.destroy('asset_files', f.uid);
    logHistory(store, f.asset, caller(req), 'delete-media', { 'asset-files': { uid: f.uid, filename: f.metadata.filename } });
    return fail(reply, 204, null);
  });

  // --- history and account-wide reads ---------------------------------------------

  app.get(`${A}/history/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    // `q` is KPI's boolean search language; `field:value` terms joined by AND are enough here.
    const terms = (queryOf(req).q ?? '').split(/\s+AND\s+/).filter(Boolean).map((t) => t.replace(/["()]/g, '').split(/:(.*)/s));
    const rows = children('history', params(req).uid)
      .filter((h) => terms.every(([field, value]) => {
        const path = field.replace(/^user__username$/, 'username').split('__');
        return String(path.reduce((o: any, k) => o?.[k], h) ?? '') === value;
      }))
      .reverse();
    return drfPage(req, port, rows.map((h) => ({
      user: userUrl(h.username), user_uid: stableUid('u', h.username), username: h.username,
      action: h.action, metadata: h.metadata, date_created: h.date_created,
    })));
  });
  app.get(`${A}/history/actions/`, async (req, reply) => {
    if (!assetOr404(req, reply)) return NOT_FOUND;
    return { actions: [...new Set(children('history', params(req).uid).map((h) => h.action))].sort() };
  });

  app.get('/api/v2/assets/hash/', async () => {
    const ids = store.list('assets', (a) => a.asset_type === 'survey').map((a) => String(shape(a).version_id)).sort();
    return { hash: ids.length ? createHash('md5').update(ids.join('')).digest('hex') : '' };
  });
  app.get('/api/v2/assets/metadata/', async () => {
    const all = store.list('assets').map(shape);
    const pairs = (values: Rec[]): string[][] => [...new Map(values.map((v) => [v.value, [v.value, v.label]])).values()] as string[][];
    return {
      languages: [...new Set(all.flatMap((a) => a.summary.languages).filter(Boolean))].sort(),
      countries: pairs(all.flatMap((a) => a.settings.country ?? [])),
      sectors: pairs(all.map((a) => a.settings.sector).filter((s) => s?.value)),
      organizations: [...new Set(all.map((a) => a.settings.organization).filter(Boolean))].sort(),
    };
  });

  // AssetBulkActionsSerializer has a single field, `payload`, like the data one.
  app.post('/api/v2/assets/bulk/', async (req, reply) => {
    const payload = bodyOf(req).payload;
    if (!payload) return fail(reply, 400, { payload: ['This field is required.'] });
    const { action, asset_uids: uids, confirm } = payload;
    if (!['archive', 'delete', 'unarchive', 'undelete'].includes(action)) return fail(reply, 400, { payload: ['Invalid `action` value'] });
    if (!uids && confirm !== true) return fail(reply, 400, { payload: ['Confirmation is required'] });
    const targets = uids ? (uids as string[]).map((u) => store.get('assets', u)) : store.list('assets');
    if (targets.some((a) => !a) || action === 'undelete') return fail(reply, 403, { detail: 'You do not have permission to perform this action.' });
    for (const a of targets as Rec[]) {
      if (action === 'delete') store.destroy('assets', a.uid);
      else if (a.has_deployment) {
        store.update('assets', a.uid, { deployment__active: action === 'unarchive', date_modified: now() });
        logHistory(store, a.uid, caller(req), action, {});
      }
    }
    return { detail: `${targets.length} project${targets.length === 1 ? ' has' : 's have'} been ${action}d` };
  });

  app.get('/api/v2/tags/', async (req) => {
    const names = [...new Set(store.list('assets').flatMap((a) => String(a.tag_string ?? '').split(',').map((t) => t.trim()).filter(Boolean)))].sort();
    return drfPage(req, port, names.map((name) => ({ name, uid: stableUid('t', name) })));
  });

  const noNlp = { total_nlp_asr_seconds: 0, total_nlp_mt_characters: 0, total_nlp_llm_requests: 0 };
  app.get('/api/v2/asset_usage/', async (req) => {
    const month = now().slice(0, 7);
    return drfPage(req, port, store.list('assets', (a) => a.has_deployment).map((a) => {
      const subs = submissionsOf(a.uid);
      return {
        asset: assetUrl(port, a.uid), asset__name: a.name, nlp_usage_current_period: noNlp, nlp_usage_all_time: noNlp,
        storage_bytes: subs.flatMap((s) => s._attachments ?? []).reduce((n: number, att: Rec) => n + (store.get('attachments', String(att.id))?.size ?? 0), 0),
        submission_count_current_period: subs.filter((s) => String(s._submission_time).startsWith(month)).length,
        submission_count_all_time: subs.length,
      };
    }));
  });
}

