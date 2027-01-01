import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { examplePdf } from '../shared/attachments.js';
import { makeForm, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';
import {
  Problem, TYPES, addDays, attachment, flagView, formFields, indexed, invalid, locationView, mergeData, nested, notFound, now, permit, pick, potentialMatches, searchRecords,
  select, selected, sortBy, subformNames, tasksOf, today, traceView, transitionView, userView, view, type Rec,
} from './model.js';

/**
 * Primero — UNICEF's child protection case management. Routes, statuses and rules
 * follow the Rails app (primeroIMS/primero fa34a17: controllers, models, views).
 *
 *  - A record's fields are flat: `{ data: { id, enabled, name_first, age, ... } }`.
 *    A write answers with only the fields it changed.
 *  - Unknown fields are dropped without an error, known ones are checked against the
 *    forms (422 `Invalid Record JSON`). So a body wrapped twice, `{ data: { data } }`,
 *    creates an empty record, which is what the adaptor's upsertCase sends.
 *  - Sign-in returns no token: an instance without single sign-on starts a cookie
 *    session. The adaptor reads `token` from the body, so without `basicAuth` in the
 *    credential it goes on to send `Bearer undefined`, which is refused.
 *  - A referral or transfer needs the case's consent fields or `consent_overridden`.
 *  - Bulk assign and bulk flag take filters, and Primero runs them in the background;
 *    here they are done at once.
 *
 * The caller acts as the user named in the credential, or as `primero` when there is
 * no such user, and may do everything: roles, record ownership and pending-transition
 * limits are not enforced. Cookie sessions are not modelled. Left out: configurations,
 * KPIs, managed report figures, web push, spreadsheets of forms and reports, and the
 * password and self-registration routes.
 */

const API = '/api/v2';
type Ctx = { p: Rec; q: Rec; data: Rec; body: Rec; user: Rec; req: FastifyRequest; reply: FastifyReply };
type Handler = (c: Ctx) => unknown;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

const plugin: MockSystemPlugin = {
  name: 'primero',
  auth: {
    required: true, schemes: ['basic', 'bearer'],
    exemptPaths: ['/api/v2/tokens', '/api/v2/primero', '/api/v2/identity_providers', '/api/v2/intakes/', '/health'],
  },
  credential: {
    type: 'userpass',
    authHeader: { scheme: 'basic', userField: 'user', passField: 'password' },
    fields: [
      { name: 'url', role: 'url' },
      { name: 'user', role: 'username', value: 'primero' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
      // Without it the adaptor signs in for a token that Primero no longer returns.
      { name: 'basicAuth', role: 'static', value: 'true' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const rows = (c: string, f?: (r: Rec) => boolean): Rec[] => store.list(c, f);
    const nextId = (c: string): number => Math.max(0, ...rows(c).map((r) => Number(r.id) || 0)) + 1;
    const put = (c: string, r: Rec): Rec => store.create(c, String(r.id), r);
    const save = (c: string, r: Rec): Rec => store.replace(c, String(r.id), r);
    const find = (c: string, id: unknown, model: string): Rec => {
      const found = store.get(c, String(id));
      if (!found) throw notFound(model, id);
      return found;
    };
    const audit = (c: Ctx, action: string, type: string, id: string) =>
      put('audit_logs', { id: nextId('audit_logs'), action, record_type: type, record_id: id, user_name: c.user.user_name, timestamp: now(), resource_url: c.req.url.split('?')[0] });

    const route = (method: Method, path: string, handler: Handler): void => {
      app.route({
        method, url: path.startsWith('/health') ? path : `${API}${path}`,
        handler: async (req, reply) => {
          try {
            if (/^Bearer\s+(undefined|null)?$/i.test(String(req.headers.authorization ?? ''))) {
              reply.code(401);
              return { error: 'You need to sign in or sign up before continuing. (Primero returned no token at sign-in: set basicAuth to true in the credential.)' };
            }
            const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Rec) : {};
            const name = (req.mockAuth as Rec)?.username;
            const user = rows('users', (u) => u.user_name === name)[0] ?? rows('users', (u) => u.user_name === 'primero')[0] ?? { id: 1, user_name: 'primero' };
            const out = await handler({ p: req.params as Rec, q: nested(req.query), body, data: (body.data ?? {}) as Rec, user, req, reply });
            if (out === undefined) { reply.code(204); return null; }
            return out;
          } catch (e) {
            if (!(e instanceof Problem)) throw e;
            reply.code(e.status);
            return { errors: [{ status: e.status, resource: req.url.split('?')[0], ...(e.detail?.length ? { detail: e.detail } : {}), message: e.text }] };
          }
        },
      });
    };
    /** `params.require(:data)`: present and not empty. */
    const needData = (c: Ctx): void => {
      if (!c.body.data || (typeof c.body.data === 'object' && !Object.keys(c.body.data).length)) throw new Problem(422, 'param is missing or the value is empty or invalid: data');
    };

    const paging = (q: Rec, per = 20, max = Infinity) => ({ per: Math.min(Number(q.per) || per, max), page: Number(q.page) || 1 });
    const page = (all: Rec[], q: Rec, render: (r: Rec) => unknown, per = 20, max = 1000): Rec => {
      const m = paging(q, per, max);
      return { data: all.slice((m.page - 1) * m.per, m.page * m.per).map(render), metadata: { total: all.length, ...m } };
    };
    /** Lists that return everything unless asked to page. */
    const maybePage = (all: Rec[], q: Rec, render: (r: Rec) => unknown, per = 20): Rec =>
      (q.page || q.per ? page(all, q, render, per) : { data: all.map(render), metadata: { total: all.length, per: null, page: null } });
    const ordered = (all: Rec[], q: Rec) => (q.order_by ? sortBy(all, q.order_by, q.order ?? 'asc', q.locale) : all);

    // ------------------------------------------------------------ sign-in, instance

    route('POST', '/tokens', (c) => {
      const u = c.body.user;
      if (!u?.user_name || !u?.password) { c.reply.code(401); return { error: 'Invalid User name or password.' }; }
      const user = rows('users', (x) => x.user_name === u.user_name)[0] ?? c.user;
      audit({ ...c, user }, 'login', 'user', String(user.id));
      c.reply.header('Set-Cookie', `_app_session=${randomUUID().replace(/-/g, '')}; path=/; HttpOnly; SameSite=Lax`);
      return { id: user.id, user_name: user.user_name, group_permission: userView(store, user).role_group_permission };
    });
    route('DELETE', '/tokens', () => ({}));
    route('GET', '/primero', () => ({
      data: { sandbox_ui: true, config_ui: 'full', allow_self_registration: false, locales: ['en', 'fr', 'ar'], webpush_enabled: false, agencies: [], agencies_logo_options: [],
        registration_streams: [{ id: 'hotline', record_type: 'case', module_id: 'primeromodule-cp' }], registration_streams_link_labels: {}, registration_streams_consent_text: {}, registration_streams_title: {}, registration_streams_thankyou_message: {}, phone_formats: {} },
    }));
    route('GET', '/identity_providers', () => ({ data: [], metadata: { use_identity_provider: false } }));
    route('GET', '/health', () => undefined);
    route('GET', '/health/:id', (c) => {
      if (['database', 'solr', 'server', 'api'].includes(c.p.id)) return undefined;
      c.reply.code(503).header('Retry-After', '60');
      return null;
    });

    // ------------------------------------------------------------ records

    const log = (type: string, id: string, action: string, user: Rec, changes: Rec[]) =>
      put('histories', { id: nextId('histories'), record_collection: type, record_id: id, datetime: now().replace(/\.\d+Z/, 'Z'), user_name: user.user_name, action, record_changes: changes });
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

    /** Merge a patch into a stored record, stamp it, log it, and say which fields moved. */
    const change = (type: string, r: Rec, patch: Rec, user: Rec): string[] => {
      const next = mergeData(r, patch, subformNames(store, type));
      const moved = Object.keys(next).filter((k) => !same(next[k], r[k]));
      if (type === 'cases' && next.status !== r.status) { next.workflow = next.status === 'closed' ? 'closed' : next.case_status_reopened ? 'reopened' : 'new'; moved.push('workflow'); }
      if (next.owned_by !== r.owned_by) {
        const owner = rows('users', (u) => u.user_name === next.owned_by)[0];
        next.owned_by_agency_id = store.get('agencies', String(owner?.agency_id))?.unique_id ?? null;
      }
      save(type, { ...next, last_updated_at: now(), last_updated_by: user.user_name });
      if (moved.length) log(type, r.id, 'update', user, moved.map((k) => ({ [k]: { from: r[k] ?? null, to: next[k] ?? null } })));
      return moved;
    };

    const create = (type: string, data: Rec, user: Rec): Rec => {
      const t = TYPES[type];
      const { id = randomUUID(), ...fields } = data;
      if (store.get(type, id)) throw new Problem(409, 'Conflict: A record with this id already exists');
      if (fields.incident_case_id) find('cases', fields.incident_case_id, 'Child');
      if (type === 'cases' && fields.date_of_birth && fields.date_of_birth > today()) throw invalid('date_of_birth', 'errors.models.child.date_of_birth');
      const at = now();
      const unique = randomUUID();
      const agency = store.get('agencies', String(user.agency_id))?.unique_id ?? null;
      const dates: Rec = { cases: { registration_date: today(), workflow: 'new' }, incidents: { date_of_first_report: today() }, tracing_requests: { inquiry_date: today() }, registry_records: { registration_date: today() }, families: { family_registration_date: today(), family_members: [] } };
      const { tracing_request_subform_section: traces, ...rest } = fields;
      const r = {
        id, unique_identifier: unique, short_id: unique.slice(-7), [t.long]: unique, [t.display]: unique.slice(-7), record_state: true, status: 'open', owned_by: user.user_name, owned_by_agency_id: agency, owned_by_groups: user.user_group_unique_ids ?? [],
        associated_user_names: [user.user_name], created_at: at, created_by: user.user_name, created_organization: agency, last_updated_by: user.user_name, ...dates[type], ...mergeData({}, rest, subformNames(store, type)), last_updated_at: at,
      };
      put(type, r);
      for (const x of (traces ?? []) as Rec[]) put('traces', { ...x, id: x.unique_id ?? randomUUID(), tracing_request_id: id, matched_case_id: null });
      log(type, id, 'create', user, Object.keys(data).map((k) => ({ [k]: { from: null, to: data[k] } })));
      return r;
    };

    /** An incident copies age, sex and date of birth from its case, where it has none of its own. */
    const fromCase = (c: Rec): Rec => ({ ...Object.fromEntries(['age', 'sex'].filter((k) => c[k] != null).map((k) => [k, c[k]])), ...(c.module_id ? { module_id: c.module_id } : {}), incident_case_id: c.id, owned_by: c.owned_by });

    /** What an operation on a record answers about the record itself. */
    const touched = (type: string, id: string, moved: string[]): Rec => select(store, type, store.get(type, id), moved);

    for (const [type, t] of Object.entries(TYPES)) {
      const get = (c: Ctx): Rec => find(type, c.p.rid, t.model);
      const one = `/${type}/:rid`;

      route('GET', `/${type}`, (c) => page(searchRecords(store, type, c.q), c.q, (r) => selected(store, type, r, c.q)));
      route('POST', `/${type}`, (c) => {
        const given = permit(store, type, c.body.data);
        const source = type === 'incidents' && given.incident_case_id ? store.get('cases', given.incident_case_id) : undefined;
        const r = create(type, source ? { ...fromCase(source), ...given } : given, c.user);
        audit(c, 'create', t.model.toLowerCase(), r.id);
        if (c.data.id) return undefined;
        const { short_id: _s, unique_identifier: _u, ...rest } = r;
        return { data: select(store, type, r, Object.keys(rest).filter((k) => !['photos', 'photo'].includes(k))) };
      });
      route('GET', one, (c) => {
        const r = get(c);
        audit(c, 'show', t.model.toLowerCase(), r.id);
        return { data: selected(store, type, r, c.q) };
      });
      route('PATCH', one, (c) => {
        const r = get(c);
        const { id: _id, tracing_request_subform_section: _t, ...patch } = permit(store, type, c.body.data);
        const moved = change(type, r, patch, c.user);
        audit(c, 'update', t.model.toLowerCase(), r.id);
        return { data: touched(type, r.id, moved) };
      });
      route('DELETE', one, (c) => { const r = get(c); change(type, r, { record_state: false }, c.user); return { data: { id: r.id } }; });

      // ---------------------------------------------------- flags, alerts, logs
      route('GET', `${one}/flags`, (c) => { const r = get(c); return { data: rows('flags', (f) => f.record_id === r.id).map((f) => flagView(store, f)) }; });
      const flag = (r: Rec, d: Rec, user: Rec): Rec => {
        if (!d.message) throw invalid('message', 'errors.models.flags.message');
        const f = put('flags', { id: nextId('flags'), record_type: type, record_id: r.id, date: d.date || today(), message: d.message, flagged_by: user.user_name, removed: false, unflag_message: null, unflagged_by: null, unflagged_date: null, created_at: now(), system_generated_followup: false });
        save(type, { ...r, flagged: true, last_updated_at: now() });
        log(type, r.id, 'flag', user, [{ flags: { from: null, to: { message: f.message, date: f.date } } }]);
        return f;
      };
      route('POST', `${one}/flags`, (c) => { const r = get(c); needData(c); const f = flag(r, c.data, c.user); return { data: { ...flagView(store, f), record: touched(type, r.id, ['flagged', 'flag_count']) } }; });
      route('PATCH', `${one}/flags/:id`, (c) => {
        const r = get(c);
        const f = store.get('flags', c.p.id);
        if (!f || f.record_id !== r.id) throw notFound('Flag', c.p.id);
        needData(c);
        const d = c.data;
        const next = save('flags', d.unflag_message ? { ...f, removed: true, unflag_message: d.unflag_message, unflagged_by: c.user.user_name, unflagged_date: today() } : { ...f, ...(d.message ? { message: d.message } : {}), ...(d.date ? { date: d.date } : {}) });
        save(type, { ...r, flagged: rows('flags', (x) => x.record_id === r.id && !x.removed).length > 0, last_updated_at: now() });
        log(type, r.id, d.unflag_message ? 'unflag' : 'flag', c.user, [{ flags: { from: { removed: f.removed }, to: { removed: next.removed } } }]);
        return { data: { ...flagView(store, next), record: touched(type, r.id, ['flagged', 'flag_count']) } };
      });
      route('GET', `${one}/alerts`, (c) => { const r = get(c); return { data: rows('alerts', (a) => a.record_id === r.id).map((a) => pick(a, ['alert_for', 'type', 'date', 'form_unique_id', 'unique_id'])) }; });
      if (type === 'cases' || type === 'incidents') route('DELETE', `${one}/alerts/:id`, (c) => {
        const r = get(c);
        for (const a of rows('alerts', (x) => x.record_id === r.id && x.unique_id === c.p.id)) store.destroy('alerts', a.id);
        return undefined;
      });
      route('GET', `${one}/record_history`, (c) => {
        const r = get(c);
        const forms = indexed(c.q.filters?.form_unique_ids);
        const names = [...(indexed(c.q.filters?.field_names) ?? []), ...(forms ? rows('forms', (f) => forms.includes(f.unique_id)).flatMap((f) => f.fields.map((x: Rec) => x.name)) : [])];
        const all = rows('histories', (h) => h.record_id === r.id).map((h) => ({ record_id: r.id, record_type: type, ...pick(h, ['datetime', 'user_name', 'action']), record_changes: names.length ? h.record_changes.filter((x: Rec) => names.includes(Object.keys(x)[0])) : h.record_changes }));
        return page((names.length ? all.filter((h) => h.record_changes.length) : all).reverse(), c.q, (h) => h);
      });
      route('GET', `${one}/access_log`, (c) => {
        const r = get(c);
        const { actions, access_users, timestamp = {} } = c.q.filters ?? {};
        const all = rows('audit_logs', (a) => a.record_id === r.id && (!actions || indexed(actions)!.includes(a.action)) && (!access_users || indexed(access_users)!.includes(a.user_name)) && (!timestamp.from || a.timestamp >= timestamp.from) && (!timestamp.to || a.timestamp <= timestamp.to));
        return page(all.reverse(), c.q, (a) => { const u = rows('users', (x) => x.user_name === a.user_name)[0]; return { ...pick(a, ['id', 'timestamp', 'action', 'record_id', 'user_name']), record_type: type, full_name: u?.full_name ?? null, role_name: rows('roles', (x) => x.unique_id === u?.role_unique_id)[0]?.name ?? null }; });
      });

      // ---------------------------------------------------- bulk operations, assignment
      const chosen = (c: Ctx): Rec[] => {
        if (!c.data.filters || !Object.keys(c.data.filters).length) throw new Problem(422, 'param is missing or the value is empty or invalid: filters');
        const found = searchRecords(store, type, { ...c.data.filters, query: c.data.query });
        if (found.length > 100) throw new Problem(422, 'case.messages.bulk_assign_limit');
        return found;
      };
      if (['cases', 'incidents', 'tracing_requests'].includes(type)) route('POST', `/${type}/flags`, (c) => {
        needData(c);
        for (const r of chosen(c)) if (c.data.message) flag(r, c.data, c.user);
        return { data: { message: c.data.message ?? null, filters: c.data.filters } };
      });
      if (['cases', 'incidents', 'families'].includes(type)) {
        route('POST', `/${type}/assigns`, (c) => {
          needData(c);
          const found = chosen(c);
          if (rows('users', (u) => u.user_name === c.data.transitioned_to).length) for (const r of found) transition(type, r, 'Assign', c.data, c.user);
          return { data: { transitioned_to: c.data.transitioned_to ?? null, filters: c.data.filters } };
        });
        route('GET', `${one}/assigns`, (c) => { const r = get(c); return { data: moves(r, c.user, ['Assign']) }; });
        route('POST', `${one}/assigns`, (c) => { const r = get(c); return moveResult(type, transition(type, r, 'Assign', c.data, c.user), c.user); });
      }
      if (type === 'cases' || type === 'incidents') route('GET', `${one}/transitions`, (c) => { const r = get(c); return { data: moves(r, c.user, c.q.types ? String(c.q.types).split(',') : undefined) }; });

      // ---------------------------------------------------- approvals
      if (['cases', 'incidents', 'tracing_requests'].includes(type)) route('PATCH', `${one}/approvals/:id`, (c) => {
        const r = get(c);
        needData(c);
        const kind = c.p.id;
        if (!['assessment', 'case_plan', 'closure', 'action_plan', 'gbv_closure'].includes(kind)) throw new Problem(404, 'Not Found', 'approvals.error_invalid_approval');
        const { approval_status: status, notes, approval_type } = c.data;
        const row: Rec = { unique_id: randomUUID(), approval_date: today(), approval_status: status };
        let patch: Rec;
        if (status === 'requested') {
          if (!rows('alerts', (a) => a.record_id === r.id && a.type === kind).length) { const id = randomUUID(); put('alerts', { id, unique_id: id, record_type: type, record_id: r.id, alert_for: 'approval', type: kind, date: today(), form_unique_id: kind === 'case_plan' ? 'case_plan' : null }); }
          patch = { [`approval_status_${kind}`]: 'pending' };
          Object.assign(row, { approval_requested_for: kind, requested_by: c.user.user_name, ...(approval_type ? { approval_for_type: approval_type } : {}) });
        } else if (status === 'approved' || status === 'rejected') {
          for (const a of rows('alerts', (x) => x.record_id === r.id && x.type === kind && x.alert_for === 'approval')) store.destroy('alerts', a.id);
          patch = { [`approval_status_${kind}`]: status, [`${kind}_approved`]: status === 'approved', [`${kind}_approved_date`]: today(), ...(notes ? { [`${kind}_approved_comments`]: notes } : {}) };
          Object.assign(row, { approval_response_for: kind, approved_by: c.user.user_name, ...(notes ? { approval_manager_comments: notes } : {}) });
        } else throw new Problem(422, 'approvals.error_invalid_status');
        patch.approval_subforms = [...(r.approval_subforms ?? []), row];
        return { data: { record: touched(type, r.id, change(type, r, patch, c.user)) } };
      });

      // ---------------------------------------------------- attachments
      if (['cases', 'incidents', 'tracing_requests'].includes(type)) {
        const file = (c: Ctx): Rec => {
          const r = get(c);
          const a = store.get('attachments', c.p.id);
          if (!a || a.record_id !== r.id) throw notFound('Attachment', c.p.id);
          return a;
        };
        const full = (a: Rec): Rec => ({ ...Object.fromEntries(Object.entries(attachment(a)).filter(([, v]) => v != null)), record: touched(type, a.record_id, []) });
        const ALLOWED: Rec = { image: /^image\/(png|jpeg)$/, audio: /^audio\//, document: /./, signature: /^image\/png$/ };
        route('POST', `${one}/attachments`, (c) => {
          const r = get(c);
          needData(c);
          const d = c.data;
          if (!d.field_name) throw invalid('field_name', "can't be blank");
          if (!ALLOWED[d.attachment_type]) throw invalid('attachment_type', d.attachment_type ? 'is not included in the list' : "can't be blank");
          const bytes = Buffer.from(String(d.attachment ?? ''), 'base64');
          const content_type = sniff(bytes, String(d.file_name ?? ''));
          if (d.attachment && !ALLOWED[d.attachment_type].test(content_type)) throw invalid('file', 'errors.models.attachment.content_type');
          const a = put('attachments', { id: nextId('attachments'), record_type: type, record_id: r.id, ...pick(d, ['field_name', 'attachment_type', 'file_name', 'date', 'description', 'comments']), is_current: d.is_current ?? false, content_type, base64: bytes.toString('base64') });
          save(type, { ...r, last_updated_at: now() });
          return { data: full(a) };
        });
        const send = (c: Ctx, pdf: boolean) => {
          const a = file(c);
          const name = pdf ? String(a.file_name).replace(/\.\w+$/, '') + '.pdf' : a.file_name;
          c.reply.type(pdf ? 'application/pdf' : a.content_type).header('Content-Disposition', `inline; filename="${name}"`);
          return pdf ? examplePdf.bytes() : Buffer.from(a.base64, 'base64');
        };
        route('GET', `${one}/attachments/:id`, (c) => send(c, false));
        route('GET', `${one}/attachments/:id/:preview`, (c) => send(c, c.p.preview === 'pdf'));
        if (type === 'cases') route('PATCH', `${one}/attachments/:id`, (c) => {
          const a = file(c);
          const fixed = ['attachment_type', 'field_name', 'file_name', 'attachment'].filter((k) => k in c.data);
          if (fixed.length) throw new Problem(422, 'Invalid Attachment JSON', fixed);
          needData(c);
          return { data: full(save('attachments', { ...a, ...Object.fromEntries(Object.entries(c.data).filter(([k]) => ['description', 'is_current', 'date', 'comments'].includes(k))) })) };
        });
        route('DELETE', `${one}/attachments/:id`, (c) => { store.destroy('attachments', String(file(c).id)); return undefined; });
      }
    }

    // ------------------------------------------------------------ transitions

    function transition(type: string, r: Rec, kind: 'Assign' | 'Referral' | 'Transfer' | 'TransferRequest', d: Rec, user: Rec): Rec {
      const to = kind === 'TransferRequest' ? r.owned_by : d.transitioned_to;
      const remote = kind !== 'Assign' && kind !== 'TransferRequest' && (d.remote === true || d.remote === 'true');
      const target = rows('users', (u) => u.user_name === to)[0];
      if (!remote && !to) throw invalid('transitioned_to', "can't be blank");
      const consent = kind === 'Assign' || kind === 'TransferRequest' || (r.disclosure_other_orgs === true && (kind === 'Transfer' || r.consent_for_services === true)) || (kind === 'Referral' && r.module_id === 'primeromodule-gbv' && r.consent_for_services === true);
      if (!consent && !d.consent_overridden) throw invalid('consent', 'transition.errors.consent');
      const role = rows('roles', (x) => x.unique_id === target?.role_unique_id)[0];
      const able = target && !target.disabled && (kind === 'Assign' || kind === 'TransferRequest' || (target.user_name !== user.user_name && (kind === 'Referral' ? role?.referral : role?.transfer)));
      if (!remote && !able) throw invalid('transitioned_to', 'transition.errors.to_user_can_receive');
      const agencyOf = (u?: Rec) => store.get('agencies', String(u?.agency_id))?.unique_id ?? null;
      const extra = ['notes', 'service', 'service_record_id', 'type_of_export', 'transitioned_to_remote', 'transitioned_to_agency', 'authorized_role_unique_id'];
      const t = put('transitions', {
        id: randomUUID(), type: kind, record_id: r.id, record_type: TYPES[type].name, status: kind === 'Assign' ? 'done' : 'in_progress', transitioned_to: to ?? null, transitioned_by: user.user_name,
        transitioned_to_user_agency: agencyOf(target), transitioned_to_user_groups: target?.user_group_unique_ids ?? null, transitioned_by_user_agency: agencyOf(user), transitioned_by_user_groups: user.user_group_unique_ids ?? [],
        record_owned_by: r.owned_by, record_owned_by_agency: r.owned_by_agency_id ?? null, record_owned_by_groups: r.owned_by_groups ?? [], consent_overridden: !!d.consent_overridden, consent_individual_transfer: !!d.consent_individual_transfer, allow_case_creation: !!d.allow_case_creation, remote,
        ...pick(d, kind === 'Assign' || kind === 'TransferRequest' ? ['notes'] : extra), data: {}, created_at: now(),
      });
      const patch: Rec = kind === 'Assign' ? { owned_by: to } : {};
      if (kind === 'Referral' || kind === 'Transfer') {
        if (to) patch.assigned_user_names = [...new Set([...(r.assigned_user_names ?? []), to])];
        if (kind === 'Transfer') { patch.transfer_status = 'in_progress'; if (remote) patch.status = 'transferred'; }
        if (d.service_record_id) patch.services_section = (r.services_section ?? []).map((s: Rec) => (s.unique_id === d.service_record_id ? { ...s, service_status_referred: true } : s));
      }
      t.moved = change(type, r, patch, user);
      if (kind === 'Assign' && type === 'cases') for (const i of rows('incidents', (x) => x.incident_case_id === r.id)) save('incidents', { ...i, owned_by: to });
      return t;
    }
    const clean = ({ moved: _m, ...t }: Rec) => t;
    const moves = (r: Rec, user: Rec, types?: string[]): Rec[] => rows('transitions', (t) => t.record_id === r.id && (!types || types.includes(t.type))).map((t) => transitionView(clean(t), user));
    const moveResult = (type: string, t: Rec, user: Rec): Rec => ({ data: { ...transitionView(clean(t), user), record: touched(type, t.record_id, t.moved ?? []) } });
    const theCase = (c: Ctx): Rec => find('cases', c.p.rid, 'Child');
    const theMove = (c: Ctx, type: string): Rec => {
      const r = theCase(c);
      const t = store.get('transitions', c.p.id);
      if (!t || t.record_id !== r.id || t.type !== type) throw notFound(type, c.p.id);
      return t;
    };
    const release = (t: Rec): Rec => ({ assigned_user_names: (store.get('cases', t.record_id).assigned_user_names ?? []).filter((u: string) => u !== t.transitioned_to) });

    for (const [path, kind] of [['referrals', 'Referral'], ['transfers', 'Transfer'], ['transfer_requests', 'TransferRequest']] as const) {
      route('GET', `/cases/:rid/${path}`, (c) => ({ data: moves(theCase(c), c.user, [kind]) }));
      route('POST', `/cases/:rid/${path}`, (c) => { const r = theCase(c); needData(c); return moveResult('cases', transition('cases', r, kind, c.data, c.user), c.user); });
      if (kind !== 'TransferRequest') route('POST', `/cases/${path}`, (c) => {
        // `params['data']['ids']`: without them there is nothing to do, and the answer is still 200.
        const ids = Array.isArray(c.data.ids) ? c.data.ids : [];
        const found = ids.map((id: string) => find('cases', id, 'Child'));
        return { data: found.map((r: Rec) => moveResult('cases', transition('cases', r, kind, c.data, c.user), c.user).data) };
      });
    }

    const ENUMS: Rec = {
      success_status: ['successful', 'not_successful'], service_implemented: ['implemented', 'not_implemented'],
      reason_not_successful: ['client_refused_services', 'lack_of_capacity', 'other', 'services_no_longer_needed', 'unable_to_contact_client', 'unable_to_contact_referred_to_organization'],
    };
    const referralParams = (d: Rec): void => {
      const bad = Object.keys(ENUMS).filter((k) => d[k] != null && !ENUMS[k].includes(d[k])).map((k) => `/${k}`);
      if (d.status !== undefined && !['in_progress', 'rejected', 'revoked', 'accepted', 'done'].includes(d.status)) bad.push('/status');
      if (bad.length) throw new Problem(422, 'Invalid Record JSON', bad);
    };
    const resolve = (t: Rec, status: string, d: Rec, user: Rec): Rec => {
      if (!d.success_status) throw invalid('base', 'errors.models.referral.success_status_present');
      if (d.success_status === 'not_successful' && !d.reason_not_successful) throw invalid('base', 'errors.models.referral.reason_not_successful_present');
      if (t.service_record_id && !d.service_implemented) throw invalid('base', 'errors.models.referral.service_implemented_present');
      const r = store.get('cases', t.record_id) as Rec;
      const services = (r.services_section ?? []).map((s: Rec) => (s.unique_id !== t.service_record_id ? s : { ...s, service_implemented: d.service_implemented, ...(d.service_implemented === 'implemented' ? { service_implemented_day_time: now() } : {}), ...(d.rejection_note ? { note_on_referral_from_provider: d.rejection_note } : {}) }));
      const moved = change('cases', r, { ...release(t), ...(r.services_section ? { services_section: services } : {}) }, user);
      return save('transitions', { ...t, status, resolved_at: now(), ...(d.rejection_note ? { rejection_note: d.rejection_note } : {}), data: Object.fromEntries(Object.keys(ENUMS).filter((k) => d[k]).map((k) => [k, d[k]])), moved });
    };
    route('PATCH', '/cases/:rid/referrals/:id', (c) => {
      let t: Rec = { ...theMove(c, 'Referral'), moved: [] };
      needData(c);
      referralParams(c.data);
      const s = c.data.status;
      if (t.status === 'in_progress' && s === 'accepted') t = save('transitions', { ...t, status: s, responded_at: now() });
      else if (t.status === 'in_progress' && s === 'rejected') t = save('transitions', { ...t, status: s, responded_at: now(), rejected_reason: c.data.rejected_reason ?? null, moved: change('cases', store.get('cases', t.record_id), release(t), c.user) });
      else if (t.status === 'accepted' && s === 'done') t = resolve(t, s, c.data, c.user);
      return moveResult('cases', t, c.user);
    });
    route('DELETE', '/cases/:rid/referrals/:id', (c) => {
      const t: Rec = { ...theMove(c, 'Referral'), moved: [] };
      needData(c);
      referralParams(c.data);
      return moveResult('cases', t.status === 'revoked' ? t : resolve(t, 'revoked', c.data, c.user), c.user);
    });
    route('PATCH', '/cases/:rid/transfers/:id', (c) => {
      const t: Rec = { ...theMove(c, 'Transfer'), moved: [] };
      const s = c.data.status;
      if (s === t.status || !((t.status === 'in_progress' && ['accepted', 'rejected'].includes(s)) || s === 'revoked')) return moveResult('cases', t, c.user);
      const r = store.get('cases', t.record_id) as Rec;
      const moved = change('cases', r, { ...release(t), transfer_status: s, ...(s === 'accepted' ? { owned_by: t.transitioned_to } : {}) }, c.user);
      if (s === 'accepted') for (const i of rows('incidents', (x) => x.incident_case_id === r.id)) save('incidents', { ...i, owned_by: t.transitioned_to });
      return moveResult('cases', save('transitions', { ...t, status: s, ...(s === 'revoked' ? {} : { responded_at: now() }), ...(s === 'rejected' ? { rejected_reason: c.data.rejected_reason ?? null } : {}), moved }), c.user);
    });
    route('PATCH', '/cases/:rid/transfer_requests/:id', (c) => {
      const t: Rec = { ...theMove(c, 'TransferRequest'), moved: [] };
      const s = c.data.status;
      if (s === t.status || !['accepted', 'rejected'].includes(s)) return moveResult('cases', t, c.user);
      if (s === 'accepted') {
        const owner = rows('users', (u) => u.user_name === t.transitioned_to)[0];
        transition('cases', store.get('cases', t.record_id), 'Transfer', { transitioned_to: t.transitioned_by, notes: t.notes, consent_overridden: t.consent_individual_transfer }, owner);
      }
      return moveResult('cases', save('transitions', { ...t, status: s, ...(s === 'rejected' ? { rejected_reason: c.data.rejected_reason ?? null } : {}) }), c.user);
    });

    // ------------------------------------------------------------ what hangs off a case

    route('GET', '/cases/:rid/incidents', (c) => { const r = theCase(c); return { data: rows('incidents', (i) => i.incident_case_id === r.id).map((i) => selected(store, 'incidents', i, c.q)) }; });
    route('GET', '/cases/:rid/incidents/new', (c) => {
      const r = theCase(c);
      return { data: { id: null, enabled: true, last_updated_at: now(), status: 'open', record_state: true, date_of_first_report: today(), ...fromCase(r), case_id_display: r.case_id_display } };
    });
    route('POST', '/cases/:rid/incidents', (c) => {
      const r = theCase(c);
      const ids = [c.data.incident_ids ?? []].flat();
      const found = ids.map((id) => find('incidents', id, 'Incident'));
      for (const i of found) change('incidents', i, { incident_case_id: r.id }, c.user);
      return undefined;
    });
    route('POST', '/cases/:rid/sync', (c) => {
      const r = theCase(c);
      save('cases', { ...r, sync_status: 'sending' });
      audit(c, 'webhook', 'child', r.id);
      return { data: { record_id: r.id, record_type: 'case', synced_at: null, sync_status: 'sending' } };
    });
    route('GET', '/cases/:rid/traces', (c) => { const r = theCase(c); return { data: rows('traces', (t) => t.matched_case_id === r.id).map((t) => traceView(store, t)) }; });
    route('GET', '/cases/:rid/potential_matches', (c) => { const r = theCase(c); return { data: { potential_matches: potentialMatches(store, rows('traces').map((trace) => ({ case: r, trace }))), record: { id: r.id, type: 'case' } } }; });
    const theTrace = (id: string) => find('traces', id, 'Trace');
    route('GET', '/traces/:id', (c) => ({ data: traceView(store, theTrace(c.p.id)) }));
    route('PATCH', '/traces/:id', (c) => {
      const t = theTrace(c.p.id);
      needData(c);
      const id = c.data.matched_case_id ?? null;
      if (id && !store.get('cases', id)) throw invalid('matched_case', 'must exist');
      return { data: traceView(store, 'matched_case_id' in c.data ? save('traces', { ...t, matched_case_id: id }) : t) };
    });
    route('GET', '/traces/:id/potential_matches', (c) => { const t = theTrace(c.p.id); return { data: { potential_matches: potentialMatches(store, rows('cases', (r) => r.record_state).map((r) => ({ case: r, trace: t }))), record: { id: t.id, type: 'trace' } } }; });
    route('GET', '/tracing_requests/:rid/traces', (c) => { const r = find('tracing_requests', c.p.rid, 'TracingRequest'); return { data: rows('traces', (t) => t.tracing_request_id === r.id).map((t) => traceView(store, t)) }; });

    // case relationships: one type with two ends, farmer_on (from) and farm_for (to)
    const relation = (x: Rec, id: string): Rec => {
      const other = store.get('cases', x.from_case_id === id ? x.to_case_id : x.from_case_id) as Rec;
      return { id: x.id, case_id: other.id, relationship_type: x.from_case_id === id ? 'farmer_on' : 'farm_for', primary: x.primary, disabled: x.disabled, data: selected(store, 'cases', other, { fields: 'short' }) };
    };
    const theRelation = (c: Ctx, r: Rec): Rec => { const x = store.get('case_relationships', c.p.id); if (!x || ![x.from_case_id, x.to_case_id].includes(r.id)) throw notFound('CaseRelationship', c.p.id); return x; };
    route('GET', '/cases/:rid/case_relationships', (c) => { const r = theCase(c); const end: Rec = { farmer_on: 'from_case_id', farm_for: 'to_case_id' }; return { data: rows('case_relationships', (x) => x[end[c.q.relationship_type]] === r.id).map((x) => relation(x, r.id)) }; });
    route('POST', '/cases/:rid/case_relationships', (c) => {
      const r = theCase(c);
      needData(c);
      const other = find('cases', c.data.case_id, 'Child');
      if (!['farmer_on', 'farm_for'].includes(c.data.relationship_type)) throw invalid('relationship_type', 'Relationship type is invalid');
      if (other.id === r.id) throw invalid('to_case_id', 'A case cannot be linked to itself');
      const from = c.data.relationship_type === 'farmer_on';
      return { data: relation(put('case_relationships', { id: randomUUID(), from_case_id: from ? r.id : other.id, to_case_id: from ? other.id : r.id, primary: false, disabled: false }), r.id) };
    });
    route('PATCH', '/cases/:rid/case_relationships/:id', (c) => { const r = theCase(c); const x = theRelation(c, r); needData(c); const d = c.data; return { data: relation(save('case_relationships', { ...x, ...(typeof d.primary === 'boolean' ? { primary: d.primary } : {}), ...(typeof d.disabled === 'boolean' ? { disabled: d.disabled } : {}) }), r.id) }; });
    route('DELETE', '/cases/:rid/case_relationships/:id', (c) => { const r = theCase(c); return { data: relation(save('case_relationships', { ...theRelation(c, r), disabled: true }), r.id) }; });

    /** FamilyLinkageService: a family member becomes a case of its own. */
    const childOf = (m: Rec, family: Rec, user: Rec): Rec => {
      const names = String(m.relation_name ?? '').split(' ').filter(Boolean);
      return create('cases', { name: m.relation_name ?? null, name_first: names[0] ?? null, ...(names.length > 1 ? { name_last: names.at(-1) } : {}), age: m.relation_age ?? null, sex: m.relation_sex ?? null, family_id: family.id, family_member_id: m.unique_id, module_id: family.module_id }, user);
    };
    const made = (r: Rec): Rec => pick(r, ['id', 'case_id_display', 'family_member_id']);
    route('POST', '/cases/:rid/family', (c) => {
      const r = theCase(c);
      needData(c);
      const m = (r.family_details_section ?? []).find((x: Rec) => x.unique_id === c.data.family_detail_id);
      if (!m) throw new Problem(404, 'Not Found', 'Family detail not found');
      const family = (r.family_id && store.get('families', r.family_id)) || create('families', { ...pick(r, ['family_number', 'family_size', 'family_notes', 'module_id']) }, c.user);
      if (!family.family_members?.some((x: Rec) => x.unique_id === m.unique_id)) save('families', { ...family, family_members: [...(family.family_members ?? []), m] });
      const child = childOf(m, family, c.user);
      if (!r.family_id) change('cases', r, { family_id: family.id }, c.user);
      return { data: { id: r.id, family_id: family.id, family_member_id: r.family_member_id ?? null, family_details_section: r.family_details_section, record: made(child) } };
    });
    route('POST', '/families/:rid/case', (c) => {
      const f = find('families', c.p.rid, 'Family');
      needData(c);
      const m = (f.family_members ?? []).find((x: Rec) => x.unique_id === c.data.family_member_id);
      if (!m) throw new Problem(404, 'Not Found', 'Family member not found');
      const child = childOf(m, f, c.user);
      const members = f.family_members.map((x: Rec) => (x === m ? { ...x, case_id: child.id, case_id_display: child.case_id_display } : x));
      save('families', { ...f, family_members: members });
      return { data: { id: f.id, family_members: members, record: made(child) } };
    });

    // ------------------------------------------------------------ flags, alerts and logs across records

    route('GET', '/flags', (c) => {
      const types = c.q.record_type ? String(c.q.record_type).split(',') : ['cases', 'incidents', 'tracing_requests'];
      const all = rows('flags', (f) => types.includes(f.record_type) && (c.q.active_only !== 'true' || !f.removed) && (c.q.flagged_by_me !== 'true' || f.flagged_by === c.user.user_name));
      return maybePage(sortBy(all, 'date', 'desc'), c.q, (f) => flagView(store, f));
    });
    route('GET', '/alerts', () => { const n = (t: string) => new Set(rows('alerts', (a) => a.record_type === t).map((a) => a.record_id)).size; return { data: { case: n('cases'), incident: n('incidents'), tracing_request: n('tracing_requests') } }; });
    route('GET', '/tasks', (c) => {
      const all = sortBy(tasksOf(store, c.user), 'due', c.q.order === 'desc' ? 'desc' : 'asc').map(({ due: _d, ...t }) => t);
      const out = page(all, c.q, (t) => t);
      out.metadata.field_names = { assessment: 'assessment_due_date', case_plan: 'case_plan_due_date', service: 'service_appointment_date', follow_up: 'followup_needed_by_date' };
      return out;
    });
    route('GET', '/audit_logs', (c) => {
      const { user_name, from, to } = c.q;
      const actions = indexed(c.q.audit_log_actions);
      const types = indexed(c.q.record_type)?.map((x) => x.toLowerCase().replace('_', ''));
      const all = rows('audit_logs', (a) => (!user_name || a.user_name === user_name) && (!actions || actions.includes(a.action)) && (!types || types.includes(a.record_type.replace('_', ''))) && (!from || a.timestamp >= from) && (!to || a.timestamp <= `${to}T23:59:59`.slice(0, 24)));
      return page(sortBy(all, c.q.order_by ?? 'timestamp', c.q.order ?? 'desc'), c.q, (a) => {
        const r = a.record_type === 'child' ? store.get('cases', a.record_id) : undefined;
        return { ...pick(a, ['id', 'record_type', 'record_id', 'user_name', 'action', 'resource_url', 'timestamp']), display_id: r?.case_id_display ?? null, display_name: a.record_type === 'user' ? a.user_name : null, log_message: { prefix: { key: `logger.${a.action}`, approval_type: null }, identifier: r?.case_id_display ?? a.record_id, suffix: { key: 'logger.by_user', user: a.user_name } }, metadata: { user_name: a.user_name } };
      }, 100);
    });
    route('GET', '/activity_log', (c) => {
      const from = c.q.datetime?.from ?? addDays(-7), to = c.q.datetime?.to ?? '9999';
      const wanted = c.q.types ? [c.q.types].flat() : ['transfer'];
      const all = rows('transitions', (t) => wanted.includes('transfer') && t.type === 'Transfer' && t.created_at >= from && t.created_at <= to).map((t) => {
        const r = store.get('cases', t.record_id) as Rec;
        return { type: 'transfer', record_type: 'case', record_id: r.id, display_id: r.case_id_display, performed_by: t.transitioned_by, datetime: t.created_at, record_access_denied: false, data: { status: { from: null, to: t.status }, owned_by: { from: t.record_owned_by, to: t.transitioned_to } } };
      });
      return { data: sortBy(all, 'datetime', c.q.order ?? 'desc'), metadata: { total: all.length } };
    });
    route('GET', '/dashboards', (c) => {
      const wanted = indexed(c.q.names);
      const open = (x: Rec = {}) => { const q = { record_state: 'true', status: 'open', ...x }; return { count: searchRecords(store, 'cases', q).length, query: Object.entries(q).map(([k, v]) => `${k}=${v}`) }; };
      const all: Rec[] = [
        { name: 'case_overview', indicators: { open: open(), updated: { ...open(), count: rows('cases', (r) => r.status === 'open' && r.last_updated_by !== c.user.user_name).length } } },
        { name: 'case_risk', indicators: { risk_level: Object.fromEntries(['high', 'medium', 'low'].map((risk_level) => [risk_level, open({ risk_level })])) } },
      ];
      return { data: all.filter((d) => !wanted || wanted.includes(d.name)).map((d) => ({ name: `dashboard.${d.name}`, type: 'indicator', indicators: d.indicators })) };
    });

    // ------------------------------------------------------------ configuration

    const english = (v: Rec | undefined, field: string, message: string): void => { if (!v?.en) throw invalid(field, message); };
    const disabledIs = (c: Ctx) => { const d = indexed(c.q.disabled); return (r: Rec) => !d || d.includes(String(r.disabled)); };
    const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const i18n = (v: unknown) => (v && typeof v === 'object' ? { en: '', fr: '', ar: '', ...(v as Rec) } : undefined);
    /** Checks of the wrong type answer 422 with the JSON pointers, as JsonValidatorService does. */
    const checked = (d: Rec, kinds: Rec): Rec => {
      const ok = (v: unknown, k: string) => (k === 'int' ? Number.isInteger(v) : k === 'bool' ? typeof v === 'boolean' : k === 'list' ? Array.isArray(v) : k === 'map' ? !!v && typeof v === 'object' && !Array.isArray(v) : typeof v === 'string');
      const known = Object.entries(d).filter(([k, v]) => k in kinds && !(kinds[k] === 'one' && typeof v === 'object'));
      const bad = known.filter(([k, v]) => !ok(v, kinds[k]) && !(v === null && kinds[k] === 'str?')).map(([k]) => `/${k}`);
      if (bad.length) throw new Problem(422, 'Invalid Record JSON', bad);
      return Object.fromEntries(known);
    };
    interface Resource { path: string; model: string; kinds: Rec; defaults: (d: Rec) => Rec; check?: (r: Rec) => void; render?: (r: Rec) => Rec; list: (c: Ctx) => unknown; merge?: (before: Rec, d: Rec) => Rec; id?: () => unknown; updateAnswer?: (r: Rec) => Rec; remove?: (r: Rec) => void }
    const crud = (x: Resource, methods = 'CRUD'): void => {
      const render = x.render ?? ((r: Rec) => r);
      const unique = (r: Rec): void => {
        if (rows(x.path, (o) => o.id !== r.id && r.unique_id && o.unique_id === r.unique_id).length) throw new Problem(409, 'Conflict: A record with this id already exists');
      };
      route('GET', `/${x.path}`, x.list);
      if (methods.includes('C')) route('POST', `/${x.path}`, (c) => {
        needData(c);
        const d = checked(c.data, x.kinds);
        if (d.id !== undefined && store.get(x.path, String(d.id))) throw new Problem(409, 'Conflict: A record with this id already exists');
        const r: Rec = { id: x.id ? x.id() : nextId(x.path), ...x.defaults(d) };
        if (d.id !== undefined && !x.id) r.id = d.id;
        x.check?.(r);
        unique(r);
        put(x.path, r);
        return c.data.id !== undefined ? undefined : { data: render(r) };
      });
      if (methods.includes('R')) route('GET', `/${x.path}/:id`, (c) => ({ data: render(find(x.path, c.p.id, x.model)) }));
      if (methods.includes('U')) route('PATCH', `/${x.path}/:id`, (c) => {
        const r = find(x.path, c.p.id, x.model);
        needData(c);
        const { id: _i, ...d } = checked(c.data, x.kinds);
        const next = x.merge ? x.merge(r, d) : { ...r, ...d };
        x.check?.(next);
        unique(next);
        save(x.path, next);
        return { data: (x.updateAnswer ?? render)(next) };
      });
      if (methods.includes('D')) route('DELETE', `/${x.path}/:id`, (c) => {
        const r = find(x.path, c.p.id, x.model);
        if (x.remove) x.remove(r);
        else store.destroy(x.path, String(r.id));
        return { data: { id: r.id } };
      });
    };
    const names = (r: Rec, d: Rec, ...keys: string[]): Rec => ({ ...r, ...d, ...Object.fromEntries(keys.filter((k) => d[k]).map((k) => [k, { ...r[k], ...d[k] }])) });

    const AGENCY = { id: 'int', unique_id: 'str', agency_code: 'str', name: 'map', description: 'map', order: 'int', telephone: 'str', services: 'list', disabled: 'bool', contact_name: 'str', contact_email: 'str', contact_phone: 'str', notes: 'str', logo_enabled: 'bool', pdf_logo_option: 'bool', terms_of_use_enabled: 'bool' };
    crud({
      path: 'agencies', model: 'Agency', kinds: AGENCY,
      list: (c) => page(ordered(rows('agencies', disabledIs(c)), c.q), c.q, (r) => r),
      defaults: (d) => ({ unique_id: `agency-${slug(d.name?.en ?? '')}`, agency_code: null, order: 0, telephone: null, services: [], logo_enabled: false, pdf_logo_option: false, terms_of_use_enabled: false, terms_of_use_uploaded_at: null, disabled: false, contact_email: null, contact_name: null, contact_phone: null, notes: null, ...d, name: i18n(d.name) ?? {}, description: i18n(d.description) ?? i18n({}) }),
      check: (r) => { english(r.name, 'name', 'errors.models.agency.name_present'); if (!r.agency_code) throw invalid('agency_code', 'errors.models.agency.code_present'); },
      merge: (r, d) => names(r, d, 'name', 'description'), remove: (r) => save('agencies', { ...r, disabled: true }),
    });
    crud({
      path: 'lookups', model: 'Lookup', kinds: { id: 'int', unique_id: 'str', name: 'map', values: 'list' },
      list: (c) => page(ordered(rows('lookups'), c.q), c.q, (r) => r),
      defaults: (d) => ({ locked: false, unique_id: `lookup-${slug(d.name?.en ?? '')}`, ...d, name: i18n(d.name) ?? {}, values: (d.values ?? []).map((v: Rec) => ({ id: v.id, ...(v.disabled !== undefined ? { disabled: v.disabled } : {}), display_text: i18n(v.display_text) ?? i18n({}) })) }),
      check: (r) => {
        english(r.name, 'name', 'errors.models.lookup.default_name');
        if (!/^lookup-/.test(r.unique_id)) throw invalid('unique_id', 'errors.models.lookup.unique_id_format');
        if (r.values.some((v: Rec) => !v.display_text?.en)) throw invalid('lookup_values', 'errors.models.field.default_options_blank');
      },
      merge: (r, d) => {
        const values = new Map<string, Rec>(r.values.map((v: Rec) => [v.id, v]));
        for (const v of (d.values ?? []) as Rec[]) {
          if (v._delete) values.delete(v.id);
          else values.set(v.id, { ...values.get(v.id), ...v, display_text: { ...i18n(values.get(v.id)?.display_text ?? {}), ...v.display_text } });
        }
        return { ...names(r, d, 'name'), values: [...values.values()] };
      },
      remove: (r) => {
        if (r.locked || rows('forms').some((f) => f.fields.some((x: Rec) => x.option_strings_source === `lookup ${r.unique_id}`))) throw invalid('name', 'errors.models.lookup.being_used');
        store.destroy('lookups', String(r.id));
      },
    });
    const LOCATION = { id: 'int', code: 'str', type: 'str', admin_level: 'int', placename: 'map', parent_code: 'str', disabled: 'bool' };
    crud({
      path: 'locations', model: 'Location', kinds: LOCATION, render: (r) => locationView(store, r, true),
      list: (c) => page(ordered(rows('locations', disabledIs(c)), { ...c.q, order_by: ({ name: 'placename', hierarchy: 'code' } as Rec)[c.q.order_by] ?? c.q.order_by }), c.q, (l) => locationView(store, l, c.q.hierarchy === 'true'), 100, Infinity),
      defaults: (d) => { const parent = rows('locations', (l) => l.code === d.parent_code)[0]; return { code: d.code, type: d.type ?? null, disabled: d.disabled ?? false, placename: i18n(d.placename) ?? {}, hierarchy: [...(parent?.hierarchy ?? []), d.code] }; },
      check: (r) => {
        if (!r.code) throw invalid('location_code', 'must not be blank');
        if (rows('locations', (l) => l.code === r.code && l.id !== r.id).length) throw invalid('location_code', 'errors.models.location.unique_location_code');
        english(r.placename, 'placename', 'errors.models.location.name_present');
      },
      merge: (r, { code: _c, parent_code, admin_level: _a, ...d }) => { const parent = parent_code && rows('locations', (l) => l.code === parent_code)[0]; return { ...names(r, d, 'placename'), ...(parent ? { hierarchy: [...parent.hierarchy, r.code] } : {}) }; },
    });
    route('POST', '/locations/update_bulk', (c) => {
      needData(c);
      const found = ([c.body.data].flat() as Rec[]).filter((d) => store.get('locations', String(d.id)));
      for (const d of found) save('locations', names(store.get('locations', String(d.id)), checked(d, { type: 'str', disabled: 'bool', placename: 'map' }), 'placename'));
      return { data: found.map((d) => locationView(store, store.get('locations', String(d.id)), false)), metadata: { total: found.length, per: 100, page: 1 } };
    });
    crud({
      path: 'forms', model: 'FormSection',
      kinds: { id: 'int', unique_id: 'str', name: 'map', description: 'map', parent_form: 'str', visible: 'bool', order: 'int', order_form_group: 'int', order_subform: 'int', form_group_id: 'str', is_nested: 'bool', mobile_form: 'bool', module_ids: 'list', fields: 'list', initial_subforms: 'int', collapsed_field_names: 'list' },
      list: (c) => ({ data: rows('forms', (f) => (!c.q.unique_id || f.unique_id === c.q.unique_id) && (!c.q.record_type || f.parent_form === c.q.record_type) && (!c.q.module_id || f.module_ids.includes(c.q.module_id)) && (!c.q.exclude_subforms || !f.is_nested)) }),
      defaults: (d) => {
        const id = d.id ?? Math.max(100, nextId('forms'));
        return { ...makeForm(id, d.unique_id ?? slug(d.name?.en ?? '').replace(/-/g, '_'), '', 'case', []), core_form: false, ...d, id, name: i18n(d.name) ?? {}, fields: (d.fields ?? []).map((f: Rec, i: number) => newField(f, id, i)) };
      },
      check: (r) => { english(r.name, 'name_en', 'errors.models.form_section.presence_of_name'); if (r.fields.some((f: Rec) => !/^[a-z][a-z0-9_]*$/.test(f.name ?? ''))) throw invalid('fields', 'errors.models.field.name_format'); },
      merge: (r, d) => {
        const all = new Map<string, Rec>(r.fields.map((f: Rec) => [f.name, f]));
        (d.fields ?? []).forEach((f: Rec) => all.set(f.name, all.has(f.name) ? names(all.get(f.name)!, f, 'display_name') : newField(f, r.id, all.size)));
        return { ...names(r, d, 'name', 'description'), fields: [...all.values()], updated_at: now() };
      },
      updateAnswer: (r) => ({ id: r.id }),
      remove: (r) => { if (r.core_form) throw new Problem(403, 'Forbidden'); store.destroy('forms', String(r.id)); },
    });
    const ROLE = { id: 'int', unique_id: 'str', name: 'str', description: 'str', group_permission: 'str', referral: 'bool', transfer: 'bool', referral_authorization: 'bool', is_manager: 'bool', disabled: 'bool', module_unique_ids: 'list', permissions: 'map', form_section_read_write: 'map' };
    crud({
      path: 'roles', model: 'Role', kinds: ROLE,
      list: (c) => {
        const q = c.q;
        const all = q.external ? rows('roles', (r) => !r.disabled && (r.referral || r.transfer)) : q.referral_authorization ? rows('roles', (r) => !r.disabled && r.referral_authorization)
          : ordered(rows('roles', (r) => disabledIs(c)(r) && (!q.group_permission || r.group_permission === q.group_permission)), q);
        return maybePage(all, q, (r) => r, 100);
      },
      defaults: (d) => ({ unique_id: `role-${slug(d.name ?? '')}`, description: null, group_permission: 'self', referral: false, transfer: false, referral_authorization: false, disabled: false, is_manager: false, reporting_location_level: null, module_unique_ids: [], form_section_read_write: {}, permissions: {}, ...d }),
      check: (r) => { if (!r.name) throw invalid('name', 'errors.models.role.name_present'); if (!Object.keys(r.permissions).length) throw invalid('permissions', 'errors.models.role.permission_presence'); },
    });
    crud({
      path: 'user_groups', model: 'UserGroup', kinds: { id: 'int', unique_id: 'str', name: 'str', description: 'str', disabled: 'bool', agency_unique_ids: 'list' },
      list: (c) => { const agencies = indexed(c.q.agency_unique_ids); return maybePage(ordered(rows('user_groups', (g) => disabledIs(c)(g) && (!agencies || g.agency_unique_ids.some((a: string) => agencies.includes(a)))), c.q), c.q, (r) => r); },
      defaults: (d) => ({ unique_id: `usergroup-${slug(d.name ?? '')}`, disabled: false, description: null, core_resource: false, agency_unique_ids: [], ...d }),
      check: (r) => { if (!r.name) throw invalid('name', 'errors.models.user_group.name_present'); },
    });
    const totals = () => ({ total_enabled: rows('users', (u) => !u.disabled).length });
    const USER = { id: 'int', user_name: 'str', full_name: 'str', email: 'str', code: 'str', phone: 'str', position: 'str', location: 'str', agency_id: 'int', agency_office: 'str?', role_unique_id: 'str', user_group_unique_ids: 'list', services: 'list', locale: 'str?', disabled: 'bool', send_mail: 'bool', password: 'str', password_confirmation: 'str' };
    const checkUser = (u: Rec): void => {
      if (!u.full_name) throw invalid('full_name', 'errors.models.user.full_name');
      if (!u.user_name) throw invalid('user_name', "can't be blank");
      if (rows('users', (x) => x.id !== u.id && x.user_name === u.user_name).length) throw invalid('user_name', 'errors.models.user.user_name_uniqueness');
      if (!rows('roles', (r) => r.unique_id === u.role_unique_id).length) throw new Problem(403, 'Forbidden');
      if (!store.get('agencies', String(u.agency_id))) throw invalid('agency', 'errors.models.user.organization');
    };
    const noPassword = ({ password: _p, password_confirmation: _c, ...d }: Rec) => d;
    route('GET', '/users', (c) => {
      const q = c.q;
      const list = (v: unknown) => (v === undefined ? undefined : [v].flat().map(String));
      const roles = list(q.role_id), agencies = list(q.agency), disabled = list(q.disabled), groups = list(q.user_group_ids);
      const all = rows('users', (u) => (!q.query || `${u.user_name} ${u.full_name} ${u.email}`.toLowerCase().includes(String(q.query).toLowerCase())) && (!q.user_name || u.user_name === q.user_name) && (!roles || roles.includes(u.role_unique_id)) && (!agencies || agencies.includes(store.get('agencies', String(u.agency_id))?.unique_id)) && (!disabled || disabled.includes(String(u.disabled))) && (!groups || u.user_group_unique_ids.some((g: string) => groups.includes(g))) && (!q.services || u.services.includes(q.services)));
      const out = page(ordered(all, q), q, (u) => userView(store, u, q.extended === 'true'));
      Object.assign(out.metadata, totals());
      return out;
    });
    route('POST', '/users', (c) => {
      needData(c);
      const d = noPassword(checked(c.data, USER));
      const u = { id: nextId('users'), services: [], user_group_unique_ids: [], locale: 'en', time_zone: 'UTC', send_mail: true, disabled: false, self_registered: false, unverified: false, duplicate: false, created_at: now(), updated_at: now(), ...d };
      if (store.get('users', String(u.id))) throw new Problem(409, 'Conflict: A record with this id already exists');
      checkUser(u);
      if (c.data.password !== undefined && c.data.password !== c.data.password_confirmation) throw invalid('password_confirmation', "doesn't match Password");
      put('users', u);
      return c.data.id !== undefined ? undefined : { data: userView(store, u), metadata: { ...totals(), maximum_users: null } };
    });
    const forMove = (can: (role: Rec) => boolean): Handler => (c) => {
      if (!['case', 'incident', 'tracing_request', 'family'].includes(c.q.record_type)) throw new Problem(403, 'Forbidden');
      const found = rows('users', (u) => {
        const role = rows('roles', (r) => r.unique_id === u.role_unique_id)[0];
        return !u.disabled && u.user_name !== c.user.user_name && !!role && can(role) && (!c.q.agency || store.get('agencies', String(u.agency_id))?.unique_id === c.q.agency) && (!c.q.service || u.services.includes(c.q.service)) && (!c.q.location || u.location === c.q.location);
      });
      return { data: found.map((u) => ({ ...pick(u, ['id', 'user_name', 'code', 'position', 'location']), agency: store.get('agencies', String(u.agency_id))?.unique_id ?? null, disabled: u.disabled, services: u.services })) };
    };
    route('GET', '/users/assign-to', forMove((r) => r.referral || r.transfer));
    route('GET', '/users/refer-to', forMove((r) => r.referral));
    route('GET', '/users/transfer-to', forMove((r) => r.transfer));
    route('GET', '/users/access', (c) => {
      const type = Object.keys(TYPES).find((k) => TYPES[k].name === c.q.record_type);
      if (!type) throw new Problem(404, 'Not Found');
      const r = find(type, c.q.record_id, TYPES[type].model);
      const who = new Set(rows('audit_logs', (a) => a.record_id === r.id && a.action === 'show').map((a) => a.user_name));
      return { data: rows('users', (u) => who.has(u.user_name)).map((u) => pick(u, ['id', 'user_name'])) };
    });
    route('POST', '/users/update_bulk', (c) => {
      needData(c);
      const ids = c.data.ids?.map(Number);
      for (const u of rows('users', (x) => (!ids || ids.includes(x.id)) && (!c.data.agency || store.get('agencies', String(x.agency_id))?.unique_id === c.data.agency))) if (typeof c.data.disabled === 'boolean') save('users', { ...u, disabled: c.data.disabled });
      return { data: [], metadata: { total: null, per: null, page: null, ...totals() } };
    });
    route('GET', '/users/:id', (c) => ({ data: userView(store, find('users', c.p.id, 'User'), c.q.extended === 'true') }));
    route('PATCH', '/users/:id', (c) => {
      const u = find('users', c.p.id, 'User');
      needData(c);
      const { id: _i, ...d } = noPassword(checked(c.data, USER));
      const next = { ...u, ...d, updated_at: now() };
      checkUser(next);
      save('users', next);
      return { data: userView(store, next), metadata: { ...totals(), maximum_users: null } };
    });
    route('DELETE', '/users/:id', (c) => { const u = find('users', c.p.id, 'User'); store.destroy('users', String(u.id)); return { data: { id: u.id } }; });

    crud({
      path: 'webhooks', model: 'Webhook', kinds: { id: 'str', events: 'one', url: 'str', role_unique_id: 'str', metadata: 'map' }, id: randomUUID,
      list: () => ({ data: rows('webhooks') }),
      // `permit(:events)` takes a single value: a list is dropped.
      defaults: (d) => ({ url: d.url, role_unique_id: d.role_unique_id, metadata: d.metadata ?? {}, events: d.events ?? [] }),
      check: (r) => { for (const k of ['events', 'url', 'role_unique_id']) if (!r[k]?.length) throw invalid(k, "can't be blank"); },
    });
    crud({
      path: 'reports', model: 'Report', kinds: { id: 'int', name: 'map', description: 'map', record_type: 'str', module_id: 'str', graph: 'bool', group_ages: 'bool', group_dates_by: 'str', disabled: 'bool', exclude_empty_rows: 'bool', fields: 'list', filters: 'list' },
      list: (c) => page(rows('reports'), c.q, (r) => r),
      render: (r) => ({ ...r, report_data: tally(r) }),
      defaults: (d) => ({ graph: false, graph_type: 'bar', exclude_empty_rows: false, group_dates_by: 'date', group_ages: false, editable: true, disabled: false, filters: [], ...d, name: i18n(d.name) ?? {}, description: i18n(d.description) ?? i18n({}), fields: (d.fields ?? []).map((f: Rec) => ({ display_name: i18n({ en: f.name }), ...f })) }),
      check: (r) => { if (!r.record_type) throw invalid('record_type', "can't be blank"); if (!r.fields.length) throw invalid('aggregate_by', "can't be blank"); english(r.name, 'name', 'errors.models.report.name_presence'); },
      merge: (r, d) => names(r, d, 'name', 'description'),
    });
    /** Counts nested by the report's fields, rows first: `{ female: { _total: 2, high: { _total: 2 } } }`. */
    const tally = (r: Rec): Rec => {
      const type = Object.keys(TYPES).find((k) => TYPES[k].name === r.record_type) ?? 'cases';
      const keys = [...r.fields].sort((a: Rec, b: Rec) => String(a.position?.type).localeCompare(String(b.position?.type))).map((f: Rec) => f.name);
      const out: Rec = {};
      for (const x of searchRecords(store, type, Object.fromEntries((r.filters ?? []).map((f: Rec) => [f.attribute, f.value])))) {
        let at = out;
        for (const k of keys) { const v = String(x[k] ?? 'incomplete_data'); at[v] ??= { _total: 0 }; at[v]._total += 1; at = at[v]; }
      }
      return out;
    };
    crud({
      path: 'saved_searches', model: 'SavedSearch', kinds: { id: 'int', name: 'str', record_type: 'str', module_ids: 'list', filters: 'list' },
      list: (c) => page(rows('saved_searches', (s) => s.user_id === c.user.id), c.q, (r) => r),
      defaults: (d) => ({ name: d.name ?? null, record_type: d.record_type ?? null, user_id: 1, filters: d.filters ?? null }),
    }, 'CD');
    route('GET', '/primero_modules', () => ({ data: rows('primero_modules').map(moduleView) }));
    route('GET', '/primero_modules/:id', (c) => ({ data: moduleView(find('primero_modules', c.p.id, 'PrimeroModule')) }));
    const moduleView = (m: Rec): Rec => ({ ...m, options: m.module_options, list_filters: {}, list_headers: {}, approvals_labels: {}, field_labels: {}, workflows: { case: { en: ['new', 'assessment', 'case_plan', 'service_provision', 'closed'].map((id) => ({ id, display_text: id.replace(/_/g, ' ') })) } } });
    route('GET', '/permissions', () => ({ data: { management: ['self', 'group', 'all', 'admin_only', 'agency', 'webhook'], resource_actions: { case: ['read', 'create', 'write', 'enable_disable_record', 'flag', 'referral', 'transfer', 'assign', 'manage'], incident: ['read', 'create', 'write', 'manage'], webhook: ['read', 'create', 'write', 'manage'] } } }));
    route('GET', '/system_settings', (c) => ({
      data: {
        base_language: 'en', case_code_format: [], auto_populate_list: [], primary_age_range: 'primero', age_ranges: { primero: ['0..5', '6..11', '12..17', '18..999'] }, primero_version: '2.16.0', config_update_lock: false, created_at: '2023-11-01T08:00:00.000Z', updated_at: '2023-11-01T08:00:00.000Z',
        locale: 'en', default_locale: 'en', rtl_locales: ['ar'], reporting_location_config: { field_key: 'owned_by_location', admin_level: 2 }, approvals_labels: { en: { assessment: 'Assessment', case_plan: 'Case Plan', closure: 'Closure' } }, export_require_password: false,
        system_options: { maximum_attachments_per_record: 100, allow_case_creation_from_referral: false, enforce_terms_of_use: false }, registry_options: null, field_labels: {}, audit_log: { actions: ['create', 'show', 'update', 'login', 'webhook'], record_types: ['case', 'incident', 'user'] },
        code_of_conduct: rows('codes_of_conduct').at(-1), ...(c.q.extended === 'true' ? { agencies: rows('agencies'), modules: rows('primero_modules').map(moduleView) } : {}),
        exact_search_fields: Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, t.ids])), phonetic_search_fields: Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, t.text])), phone_number_search_fields: { cases: ['telephone_current'] },
      },
    }));
    const contact = (): Rec => rows('contact_information')[0];
    route('GET', '/contact_information', () => { const { id: _i, ...x } = contact(); return { data: { ...x, system_version: '2.16.0' } }; });
    route('PATCH', '/contact_information', (c) => { needData(c); return { data: save('contact_information', { ...contact(), ...checked(c.data, Object.fromEntries(['name', 'organization', 'phone', 'location', 'other_information', 'support_forum', 'email', 'position'].map((k) => [k, 'str']))) }) }; });
    route('GET', '/codes_of_conduct', () => { const x = rows('codes_of_conduct').at(-1); if (!x) throw new Problem(404, 'Not Found'); return { data: x }; });
    route('POST', '/codes_of_conduct', (c) => {
      needData(c);
      const d = checked(c.data, { title: 'str', content: 'str' });
      for (const k of ['title', 'content']) if (!d[k]) throw invalid(k, `errors.models.code_of_conduct.${k}_present`);
      return { data: put('codes_of_conduct', { id: nextId('codes_of_conduct'), ...d, created_on: now(), created_by: c.user.user_name }) };
    });

    // ------------------------------------------------------------ bulk exports

    const exportView = (x: Rec): Rec => { const { csv: _c, ...r } = x; return { ...r, ...(x.status === 'job.status.complete' ? { export_file: `${API}/exports/${x.id}/export_file` } : {}) }; };
    route('GET', '/exports', (c) => page(sortBy(rows('exports', (x) => x.owned_by === c.user.user_name && (c.q.status ? x.status === c.q.status : x.status !== 'job.status.archived') && (!c.q.record_type || x.record_type === c.q.record_type) && (!c.q.export_format || x.export_format === c.q.export_format)), 'started_on', c.q.order ?? 'desc'), c.q, exportView));
    route('POST', '/exports', (c) => {
      needData(c);
      const d = c.data;
      const type = Object.keys(TYPES).find((k) => TYPES[k].name === d.record_type);
      if (!type || !['csv', 'json', 'list_view_csv', 'xlsx', 'pdf', 'photowall', 'unhcr_csv', 'custom', 'duplicate_id_csv'].includes(d.export_format)) throw new Problem(403, 'Forbidden');
      const found = searchRecords(store, type, { ...d.filters, query: d.query });
      const columns = ['id', ...formFields(store, type).filter((f) => !['photo_upload_box', 'document_upload_box', 'subform'].includes(f.type)).map((f) => f.name)];
      const cell = (v: unknown) => { const s = v == null ? '' : [v].flat().join(', '); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
      const csv = [columns.join(','), ...found.map((r) => columns.map((k) => cell(r[k])).join(','))].join('\n') + '\n';
      const x = put('exports', { id: nextId('exports'), status: 'job.status.processing', owned_by: c.user.user_name, started_on: now(), record_type: d.record_type, export_format: d.export_format, file_name: d.file_name ?? `${type}-${today()}`, ...(d.filters ? { filters: d.filters } : {}), csv });
      const answer = exportView(x);
      // The job has run by the time anyone asks again.
      save('exports', { ...x, status: 'job.status.complete', completed_on: now() });
      return { data: answer };
    });
    route('GET', '/exports/:id', (c) => ({ data: exportView(find('exports', c.p.id, 'BulkExport')) }));
    route('GET', '/exports/:id/export_file', (c) => {
      const x = find('exports', c.p.id, 'BulkExport');
      c.reply.type('application/octet-stream').header('Content-Disposition', `inline; filename="${x.file_name}.csv"`);
      return Buffer.from(x.csv);
    });
    route('DELETE', '/exports/:id', (c) => { const x = find('exports', c.p.id, 'BulkExport'); save('exports', { ...x, status: 'job.status.archived' }); return { data: { id: x.id } }; });

    // ------------------------------------------------------------ public intake

    const stream = (c: Ctx): void => { if (c.p.id !== 'hotline') throw new Problem(404, 'Not Found'); };
    route('POST', '/intakes/:id', (c) => {
      stream(c);
      needData(c);
      const owner = rows('users', (u) => u.user_name === 'caseworker1')[0] ?? c.user;
      const given = permit(store, 'cases', c.body.data);
      const r = create('cases', { ...given, status: 'identified', module_id: 'primeromodule-cp' }, owner);
      return { data: select(store, 'cases', r, [...Object.keys(given), 'status', 'case_id_display', 'created_at']) };
    });
    route('GET', '/intakes/:id/forms', (c) => { stream(c); return { data: rows('forms', (f) => ['basic_identity', 'protection_concerns'].includes(f.unique_id)) }; });
    route('GET', '/intakes/:id/lookups', (c) => page(ordered(rows('lookups'), c.q), c.q, (r) => r));
  },

  seed,
};

/** What the file is, from its first bytes (Marcel reads the content, then the name). */
function sniff(b: Buffer, name: string): string {
  if (b.subarray(0, 4).toString('latin1') === '\x89PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ csv: 'text/csv', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', mp3: 'audio/mpeg', m4a: 'audio/mp4' } as Record<string, string>)[ext] ?? 'text/plain';
}

function newField(f: Rec, form: number, i: number): Rec {
  return { id: form * 100 + i + 1, type: 'text_field', visible: true, mobile_visible: true, editable: true, disabled: false, multi_select: false, required: false, show_on_minify_form: false, matchable: false, order: i, ...f, form_section_id: form, display_name: { en: '', fr: '', ar: '', ...f.display_name } };
}

export default plugin;
