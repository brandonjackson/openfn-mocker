import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { Couch, CouchError, type Doc } from './couch.js';
import { ApiError, Model } from './model.js';
import { VERSION, seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * CHT / Community Health Toolkit (Medic): a community-health Digital Public Good
 * on CouchDB. The cht adaptor is a generic client (get/post/put/request), so the
 * mock covers both halves of a real server, and both act on the same documents:
 *  - the CHT API under /api: contacts, reports, users, targets, SMS, exports.
 *    Rules and messages follow cht-core (api/src/controllers, model.ts here).
 *  - the CouchDB database behind it at /medic, plus /_session (couch.ts).
 * Quirks worth knowing:
 *  - A CHT API error is plain text unless the client asks for application/json
 *    alone; a CouchDB error is always `{ error, reason }`.
 *  - A contact created under a configured type is stored as `type: 'contact'`
 *    with the type in `contact_type`; older documents carry the type itself.
 *  - Updates replace the whole record: `_rev`, `reported_date`, `type` and the
 *    parent lineage must come back unchanged.
 *  - Exports are CSV downloads, except dhis, which is a DHIS2 dataValueSet.
 */

/** One CSV line as cht-core writes it: strings and arrays quoted, quotes backslash-escaped. */
function csvLine(cells: unknown[]): string {
  return (
    cells
      .map((cell) => {
        if (typeof cell === 'string') return `"${cell.replace(/"/g, '\\"')}"`;
        if (Array.isArray(cell)) return `"${JSON.stringify(cell).replace(/"/g, '\\"')}"`;
        return cell ?? '';
      })
      .join(',') + '\n'
  );
}

/** Dot-notation paths of a report's `fields` (arrays stay one cell), as report-mapper does. */
function flatten(fields: Record<string, any>, prepend: string[] = []): Record<string, any> {
  const acc: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    const path = [...prepend, k];
    if (typeof v === 'object' && v && !Array.isArray(v)) Object.assign(acc, flatten(v, path));
    else acc[path.join('.')] = v;
  }
  return acc;
}

/** Expand `filters[date][from]=1` into nested objects, as the server's qs parser does. */
function nested(query: Record<string, any>): Doc {
  const out: Doc = {};
  for (const [key, value] of Object.entries(query)) {
    const path = key.replace(/\]/g, '').split('[');
    let at = out;
    path.slice(0, -1).forEach((k) => (at = at[k] = at[k] && typeof at[k] === 'object' ? at[k] : {}));
    at[path[path.length - 1]] = value;
  }
  return out;
}

const downloadStamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const attachmentHeader = (reply: FastifyReply, type: string, ext: 'csv' | 'json') =>
  reply
    .header('content-type', ext === 'csv' ? 'text/csv' : 'application/json')
    .header('content-disposition', `attachment; filename=${type}-${downloadStamp()}.${ext}`);

const USER = 'org.couchdb.user:';
const REPLICATION_LIMIT = 10_000;
/** The states of an outgoing message, as monitoring groups them. */
const MESSAGE_STATES = {
  pending: ['pending', 'forwarded-to-gateway', 'received-by-gateway', 'forwarded-by-gateway'],
  final: ['sent', 'delivered', 'failed'],
  muted: ['denied', 'cleared', 'muted', 'duplicate'],
};
/** What cht-gateway calls each delivery status, and what CHT stores for it. */
const GATEWAY_STATES: Record<string, string> = {
  UNSENT: 'received-by-gateway', PENDING: 'forwarded-by-gateway', SENT: 'sent', DELIVERED: 'delivered', FAILED: 'failed',
};

type Ctx = { params: Record<string, string>; query: Record<string, any>; body: Doc; req: FastifyRequest; reply: FastifyReply };

const plugin: MockSystemPlugin = {
  name: 'cht',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'medic' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    const couch = new Couch(store);
    const model = new Model(couch);
    const startedAt = Date.now();

    // Attachments are stored as sent; every other body is JSON (server.ts parses it leniently).
    app.addContentTypeParser(/^(image|audio|video)\/|^application\/(octet-stream|pdf)/, { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

    const route = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, handler: (c: Ctx) => unknown) =>
      app.route({
        method,
        url,
        handler: async (req, reply) => {
          const body = req.body && typeof req.body === 'object' ? (req.body as Doc) : {};
          try {
            return await handler({ params: req.params as Record<string, string>, query: (req.query ?? {}) as Record<string, any>, body, req, reply });
          } catch (err) {
            if (err instanceof CouchError) return reply.code(err.status).send({ error: err.error, reason: err.reason });
            if (!(err instanceof ApiError)) throw err;
            reply.code(err.status);
            if (req.headers.accept?.startsWith('application/json')) {
              const error = err.translation ? { message: err.message, ...err.translation } : err.message;
              return reply.send({ code: err.status, error, ...(err.details === undefined ? {} : { details: err.details }) });
            }
            return reply.type('text/plain').send(err.message + (err.details === undefined ? '' : `: ${JSON.stringify(err.details)}`));
          }
        },
      });
    const lineage = (query: Record<string, any>) => query.with_lineage === 'true';

    // ------------------------------------------------ people, places, contacts
    route('GET', '/api/v1/person', ({ query }) => model.page(model.byType(query.type, 'person'), query, 100));
    route('POST', '/api/v1/person', ({ body }) => model.createPerson(body));
    route('GET', '/api/v1/person/:id', ({ params, query }) => model.get('Person', params.id, lineage(query)));
    route('PUT', '/api/v1/person/:id', ({ params, body }) => model.update('Person', params.id, body));
    route('GET', '/api/v1/place', ({ query }) => model.page(model.byType(query.type, 'place'), query, 100));
    route('POST', '/api/v1/place', ({ body }) => model.createPlace(body));
    route('GET', '/api/v1/place/:id', ({ params, query }) => model.get('Place', params.id, lineage(query)));
    route('PUT', '/api/v1/place/:id', ({ params, body }) => model.update('Place', params.id, body));

    route('GET', '/api/v1/contact', ({ query }) => {
      if (!query.ids && !query.type && !query.phone) throw new ApiError(400, 'Either query param ids, type or phone is required');
      const found = query.ids ? model.byIds(query.ids, (d) => model.isContact(d)) : query.phone ? model.byPhones(query.phone) : model.byType(query.type, 'contact');
      return model.page(found, query, 100);
    });
    route('GET', '/api/v1/contact/uuid', ({ query }) => {
      if (!query.freetext && !query.type && !query.phone) throw new ApiError(400, 'Either query param freetext, type or phone is required');
      let found = query.phone ? model.byPhones(query.phone) : query.type ? model.byType(query.type, 'contact') : couch.all((d) => model.isContact(d));
      if (query.freetext && !query.phone) found = model.freetext(found, query.freetext);
      return model.page(found.map((d) => d._id), query, 10_000);
    });
    route('POST', '/api/v1/contact/summary', ({ body }) => model.byIds(body.ids ?? '', (d) => model.isContact(d)).map((d) => model.summary(d)));
    route('GET', '/api/v1/contact/:id', ({ params, query }) => model.get('Contact', params.id, lineage(query)));

    const byPhone = (phone: unknown) => {
      const number = String(phone ?? '').replace(/[\s()-]/g, '');
      if (!/^\+?\d{7,15}$/.test(number)) throw new CouchError(400, 'bad_request', '`phone` parameter is required and must be a valid phone number');
      const docs = model.byPhones(number);
      if (!docs.length) throw new CouchError(404, 'not_found', 'no matches found');
      return { ok: true, docs: docs.map((d) => model.hydrate(d)) };
    };
    route('GET', '/api/v1/contacts-by-phone', ({ query }) => byPhone(query.phone));
    route('POST', '/api/v1/contacts-by-phone', ({ body }) => byPhone(body.phone));

    // The deprecated writes: they take a place inline or by id, and answer CouchDB's { ok, id, rev }.
    const legacyParent = (ref: unknown): Doc | undefined => {
      if (!ref) return undefined;
      const place = typeof ref === 'string' ? couch.find(ref) : couch.find(createLegacyPlace(ref as Doc).id);
      if (!place || !model.isPlace(place)) throw new ApiError(404, 'Failed to find place.');
      return model.minify(place);
    };
    const createLegacyPerson = (input: Doc) => {
      const { place, ...person } = { type: 'person', ...input } as Doc;
      if (!model.isPerson(person)) throw new ApiError(400, 'Wrong type, this is not a person.');
      if (person.name === undefined) throw new ApiError(400, 'Person is missing a "name" property.');
      if (typeof person.name !== 'string') throw new ApiError(400, 'Property "name" must be a string.');
      const parent = place ? legacyParent(place) : person.parent;
      return couch.put({ ...person, reported_date: new Date(person.reported_date ?? Date.now()).valueOf(), ...(parent ? { parent } : {}) });
    };
    const createLegacyPlace = (input: Doc): Doc => {
      const { contact, parent, ...place } = input;
      if (!model.isPlace(place)) throw new ApiError(400, 'Wrong type, object  is not a place.');
      if (place.name === undefined) throw new ApiError(400, 'Place  is missing a "name" property.');
      const parents = model.settings().contact_types.find((t: Doc) => t.id === model.typeId(place))?.parents;
      if (parents?.length && !parent) throw new ApiError(400, 'Place  is missing a "parent" property.');
      const up = legacyParent(parent);
      if (parents?.length && !parents.includes(model.typeId(couch.find(up!._id)))) {
        throw new ApiError(400, `${model.typeId(place)} "" should have one of the following parent types: "${parents}".`);
      }
      if (typeof contact === 'string' && !model.isPerson(couch.find(contact))) throw new ApiError(404, 'Failed to find person.');
      const doc = { ...place, reported_date: new Date(place.reported_date ?? Date.now()).valueOf(), ...(up ? { parent: up } : {}) };
      const made = couch.put({ ...doc, ...(typeof contact === 'string' ? { contact } : {}) });
      if (!contact) return made;
      if (typeof contact === 'string') return { ...made, contact: { id: contact } };
      const person = createLegacyPerson({ ...contact, place: made.id });
      const linked = couch.put({ ...couch.get(made.id), contact: model.minify(couch.get(person.id)) });
      return { id: linked.id, rev: linked.rev, contact: { id: person.id } };
    };
    const notEmpty = (body: Doc) => {
      if (!Object.keys(body).length) throw new ApiError(400, 'Request body is empty or Content-Type header was not set to application/json.');
      return body;
    };
    route('POST', '/api/v1/people', ({ body }) => createLegacyPerson(notEmpty(body)));
    route('POST', '/api/v1/places', ({ body }) => createLegacyPlace(notEmpty(body)));

    // ---------------------------------------------------------------- reports
    route('GET', '/api/v1/report', ({ query }) => {
      if (!query.ids) throw new ApiError(400, 'Query param ids is required');
      return model.page(model.byIds(query.ids, (d) => model.isReport(d)), query, 100);
    });
    route('POST', '/api/v1/report', ({ body }) => model.createReport(body));
    route('GET', '/api/v1/report/uuid', ({ query }) => {
      const reports = couch.all((d) => model.isReport(d));
      if (query.freetext !== undefined || query.form === undefined) return model.page(model.freetext(reports, query.freetext).map((d) => d._id), query, 10_000);
      const forms = [...new Set([query.form].flat().flatMap((f: string) => f.split(',')).filter(Boolean))];
      if (!forms.length) throw new ApiError(400, 'Invalid forms [[]].');
      return model.page(forms.flatMap((f) => reports.filter((d) => d.form === f)).map((d) => d._id), query, 10_000);
    });
    route('POST', '/api/v1/report/summary', ({ body }) => model.byIds(body.ids ?? '', (d) => model.isReport(d)).map((d) => model.summary(d)));
    route('GET', '/api/v1/report/:id', ({ params, query }) => model.get('Report', params.id, lineage(query)));
    route('PUT', '/api/v1/report/:id', ({ params, body }) => model.update('Report', params.id, body));

    // ---------------------------------------------------------------- targets
    const isTarget = (d?: Doc) => d?.type === 'target';
    route('GET', '/api/v1/target', ({ query }) => {
      const contacts = query.contact_id ? [query.contact_id] : String(query.contact_ids ?? '').split(',').filter(Boolean);
      if (!contacts.length) throw new ApiError(400, 'Invalid contact identifiers [[]].');
      if (!/^\d{4}-\d{2}$/.test(query.reporting_period ?? '')) throw new ApiError(400, `Invalid reporting period: [${JSON.stringify(query.reporting_period)}].`);
      const found = couch.all((d) => isTarget(d) && d.reporting_period === query.reporting_period && contacts.includes(d.owner));
      return model.page(found, query, 100);
    });
    route('GET', '/api/v1/target/:id', ({ params }) => {
      const doc = couch.find(params.id);
      if (!isTarget(doc)) throw new ApiError(404, 'Target not found');
      return doc;
    });

    // ------------------------------------------------------- records and SMS
    /** A failure the server did not foresee answers 500, with what it may tell the client. */
    const publicError = (message: string) => new ApiError(500, 'Server error', message);
    const saveRecord = (record: Doc) => ({ success: true, id: couch.put(record).id });
    /** An SMS that matches no form is kept as a plain message. */
    const smsRecord = (sms: Doc): Doc => {
      const sender = couch.all((d) => d.phone === sms.from && model.isContact(d))[0];
      return {
        type: 'data_record', from: sms.from, errors: [], tasks: [], fields: {},
        reported_date: Number(sms.sent_timestamp) || Date.now(),
        sms_message: { type: 'sms_message', message: sms.message, from: sms.from, ...(sms.gateway_ref ? { gateway_ref: sms.gateway_ref } : {}) },
        ...(sender ? { contact: model.minify(sender) } : {}),
      };
    };
    route('POST', '/api/v2/records', ({ body, req }) => {
      if (req.headers['content-type']?.includes('urlencoded')) {
        if (body.from === undefined) throw publicError('Missing required value: from');
        if (body.message === undefined) throw publicError('Missing required field: message');
        return saveRecord(smsRecord(body));
      }
      const { _meta: meta, ...data } = body;
      if (!meta) throw publicError('Missing _meta property.');
      if (!meta.form) throw publicError('Missing required field: form');
      const form = String(meta.form).toUpperCase();
      const definition = model.settings().forms?.[form];
      if (!definition) throw publicError(`Form not found: ${form}`);
      const values: Doc = Object.fromEntries(
        Object.entries(data).map(([k, v]) => [k.toLowerCase(), definition.fields[k]?.type === 'date' ? new Date(v as string).valueOf() : v])
      );
      const fields = Object.fromEntries(Object.keys(definition.fields).filter((k) => values[k] !== undefined).map((k) => [k, values[k]]));
      const absent = Object.entries<Doc>(definition.fields).filter(([k, f]) => f.required && !values[k]).map(([k]) => k);
      const sender = couch.all((d) => d.phone === meta.from && model.isContact(d))[0];
      return saveRecord({
        type: 'data_record', from: meta.from, form,
        errors: absent.length ? [{ code: 'sys.missing_fields', fields: absent, message: `Missing or invalid fields: ${absent.join(', ')}.` }] : [],
        tasks: [], fields, reported_date: Number(meta.reported_date) || Date.now(), sms_message: { ...meta, form },
        ...(sender ? { contact: model.minify(sender) } : {}),
      });
    });

    const tasksOf = (d: Doc): Doc[] => [...(d.tasks ?? []), ...(d.scheduled_tasks ?? [])];
    const setTaskState = (messageId: string, state: string) => {
      const doc = couch.all((d) => tasksOf(d).some((t) => t.messages?.some((m: Doc) => m.uuid === messageId)))[0];
      if (!doc) return;
      const next = structuredClone(doc);
      const task = tasksOf(next).find((t) => t.messages?.some((m: Doc) => m.uuid === messageId))!;
      if (task.state === state) return;
      task.state = state;
      task.state_history = [...(task.state_history ?? []), { state, timestamp: new Date().toISOString() }];
      couch.put(next);
    };
    route('GET', '/api/sms', () => ({ 'medic-gateway': true }));
    route('POST', '/api/sms', ({ body }) => {
      for (const m of body.messages ?? []) {
        const known = couch.all((d) => d.sms_message?.gateway_ref === m.id).length;
        if (m.id && m.content && m.from && !known) couch.put(smsRecord({ from: m.from, message: m.content, gateway_ref: m.id, sent_timestamp: m.sms_sent }));
      }
      for (const u of body.updates ?? []) setTaskState(u.id, GATEWAY_STATES[u.status] ?? 'unrecognised');
      const messages = couch
        .all((d) => d.type === 'data_record' || d.type === 'token_login')
        .flatMap(tasksOf)
        .filter((t) => ['pending', 'forwarded-to-gateway'].includes(t.state))
        .flatMap((t) => t.messages ?? [])
        .map((m: Doc) => ({ content: m.message, to: m.to, id: m.uuid }));
      messages.forEach((m) => setTaskState(m.id, 'forwarded-to-gateway'));
      return { messages };
    });

    // ----------------------------------------------------------------- users
    const users = () => store.list('users').sort((a, b) => (a._id < b._id ? -1 : 1));
    const saveUser = (doc: Doc) => {
      const _rev = `${(Number.parseInt(doc._rev ?? '0', 10) || 0) + 1}-${randomUUID().replace(/-/g, '')}`;
      store.replace('users', doc._id, { ...doc, _rev });
      return { id: doc._id as string, rev: _rev };
    };
    const badUser = (message: string, translationKey: string, translationParams?: Doc) =>
      new ApiError(400, message, undefined, { translationKey, ...(translationParams ? { translationParams } : {}) });
    const isOffline = (roles: string[]) =>
      !roles.some((r) => ['admin', '_admin', 'mm-online'].includes(r)) && (!roles.some((r) => model.settings().roles[r]) || roles.some((r) => model.settings().roles[r]?.offline));
    const placeIds = (place: unknown) => (place === undefined || place === null ? undefined : [place].flat().map((p: any) => (typeof p === 'string' ? p : p?._id)).filter(Boolean));
    const checkUser = (data: Doc, facilities: string[]) => {
      if (data.password !== undefined && String(data.password).length < 8) {
        throw badUser('The password must be at least 8 characters long.', 'password.length.minimum', { minimum: 8 });
      }
      for (const id of placeIds(data.place) ?? []) if (!model.isPlace(couch.find(id))) throw new ApiError(404, `Failed to find place ${id}`);
      if (Array.isArray(data.place) && data.place.length > 1 && !data.roles?.some((r: string) => model.settings().permissions.can_have_multiple_places?.includes(r))) {
        throw badUser('This user cannot have multiple places', 'field is required', { field: 'Place' });
      }
      if (data.contact) {
        const id = typeof data.contact === 'string' ? data.contact : data.contact._id;
        const contact = couch.find(id);
        if (!contact || !model.isContact(contact)) throw new ApiError(404, `Contact not found [${id}].`);
        if (!model.isPerson(contact)) throw badUser('Wrong type, contact is not a person.', 'contact.type.wrong');
        if (!facilities.some((f) => model.hasParent(contact, f))) throw badUser('Contact is not within place.', 'configuration.user.place.contact');
      }
    };
    const online = (roles: string[]) => (isOffline(roles) ? roles : [...new Set([...roles, 'mm-online'])]);
    /** Text the user a login link instead of setting a password. */
    const enableTokenLogin = (user: Doc, phone: string) => {
      const expiration_date = Date.now() + 86_400_000;
      const token = randomUUID().replace(/-/g, '').repeat(2);
      const message = (text: string) => ({ state: 'pending', state_history: [{ state: 'pending', timestamp: new Date().toISOString() }], messages: [{ to: phone, message: text, uuid: randomUUID() }] });
      couch.put({
        _id: `token:login:${token}`, type: 'token_login', reported_date: Date.now(), user: user._id,
        tasks: [message(model.settings().token_login.message), message(`${model.settings().app_url}/medic/login/token/${token}`)],
      });
      saveUser({ ...user, token_login: { active: true, token, expiration_date } });
      couch.put({ ...couch.get(user._id), token_login: { active: true, expiration_date } });
      return { expiration_date };
    };
    const createUser = (data: Doc): Doc => {
      const required = ['username', data.token_login === true ? 'phone' : data.oidc_username ? '' : 'password'];
      const roles: string[] = data.roles ?? (data.type ? [data.type] : []);
      if (!roles.length) required.push('type or roles');
      else if (isOffline(roles)) required.push('place', 'contact');
      const absent = required.filter((f) => f && (data[f] === undefined || data[f] === '' || (Array.isArray(data[f]) && !data[f].length)));
      if (absent.length) throw badUser(`Missing required fields: ${absent.join(', ')}`, 'fields.required', { fields: absent.join(', ') });
      const phone = data.phone?.replace(/[\s()-]/g, '');
      if (data.token_login === true && !/^\+?\d{7,15}$/.test(phone)) throw badUser('A valid phone number is required for SMS login.', 'configuration.enable.token.login.phone');
      if (!/^[a-z0-9_-]+$/.test(data.username)) {
        throw badUser('Invalid user name. Valid characters are lower case letters, numbers, underscore (_), and hyphen (-).', 'username.invalid');
      }
      const _id = USER + data.username;
      if (store.get('users', _id) || couch.find(_id)) throw badUser(`Username "${data.username}" already taken.`, 'username.taken', { username: data.username });
      const facility_id = placeIds(data.place) ?? null;
      checkUser({ ...data, roles }, facility_id ?? []);
      const contact_id = typeof data.contact === 'object' ? data.contact?._id : data.contact;
      const shared = { name: data.username, roles: online(roles), facility_id, contact_id };
      const user = saveUser({ _id, type: 'user', ...shared, ...(data.oidc_username ? { oidc_username: data.oidc_username } : {}), ...(data.known === undefined ? {} : { known: data.known }) });
      const extra = Object.fromEntries(['fullname', 'email', 'phone', 'external_id', 'known'].filter((k) => data[k] !== undefined).map((k) => [k, k === 'phone' ? phone : data[k]]));
      const settings = couch.put({ _id, type: 'user-settings', ...shared, ...extra });
      return {
        user,
        'user-settings': { id: settings.id, rev: settings.rev },
        ...(data.token_login === true ? { token_login: enableTokenLogin(store.get('users', _id), phone) } : {}),
      };
    };
    const findUser = (username: string) => {
      const user = store.get('users', USER + username);
      if (!user) throw new ApiError(404, `Failed to find user with name [${username}] in the [users] database.`);
      return user;
    };
    const mapUser = (user: Doc): Doc => {
      const s = couch.find(user._id) ?? {};
      const places = [user.facility_id ?? []].flat().map((id: string) => couch.find(id)).filter(Boolean);
      const out: Doc = {
        id: user._id, rev: user._rev, username: user.name, fullname: s.fullname, email: s.email, phone: s.phone, place: places.length ? places : null,
        roles: user.roles, contact: couch.find(user.contact_id ?? ''), external_id: s.external_id, known: user.known, oidc_username: user.oidc_username,
      };
      return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
    };
    route('GET', '/api/v2/users', ({ query }) =>
      users()
        .filter((u) => (!query.facility_id || [u.facility_id].flat().includes(query.facility_id)) && (!query.contact_id || u.contact_id === query.contact_id))
        .map(mapUser)
    );
    route('GET', '/api/v2/users/:username', ({ params }) => mapUser(findUser(params.username)));
    // One user or many; in a list, a user that fails has an error in its place and the rest are created.
    route('POST', '/api/v2/users', ({ body }) => {
      if (!Array.isArray(body)) return createUser(body);
      return body.map((user: Doc) => {
        try {
          return createUser(user);
        } catch (err) {
          if (err instanceof ApiError) return { error: err.message };
          throw err;
        }
      });
    });
    route('POST', '/api/v3/users', ({ body }) => createUser(body));
    route('POST', '/api/v3/users/:username', ({ params, body }) => {
      const data = notEmpty(body);
      const editable = ['password', 'known', 'place', 'contact', 'type', 'roles', 'oidc_username', 'fullname', 'email', 'phone', 'external_id', 'token_login', 'language'];
      if (!editable.some((k) => data[k] !== undefined && data[k] !== null) && data.place !== null && data.contact !== null) {
        throw badUser(`One of the following fields are required: ${editable.join(', ')}`, 'fields.one.required', { fields: editable.join(', ') });
      }
      const user = findUser(params.username);
      const facility_id = data.place === undefined ? user.facility_id : placeIds(data.place) ?? null;
      const roles = data.roles ? online(data.roles) : user.roles;
      if (data.place === null && isOffline(roles)) throw badUser('Place field is required for offline users', 'field is required', { field: 'Place' });
      checkUser({ ...data, roles }, [facility_id ?? []].flat());
      const contact_id = data.contact === undefined ? user.contact_id : typeof data.contact === 'object' ? data.contact?._id ?? null : data.contact;
      const shared = { roles, facility_id, contact_id };
      const saved = saveUser({ ...user, ...shared, ...(data.known === undefined ? {} : { known: data.known }) });
      const extra = Object.fromEntries(['fullname', 'email', 'phone', 'external_id', 'known'].filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));
      const settings = couch.put({ ...couch.get(user._id), ...shared, ...extra });
      return {
        user: saved,
        'user-settings': { id: settings.id, rev: settings.rev },
        ...(data.token_login === true ? { token_login: enableTokenLogin(store.get('users', user._id), couch.get(user._id).phone) } : {}),
      };
    });
    // The login is deleted; the settings document stays, marked inactive.
    route('DELETE', '/api/v1/users/:username', ({ params }) => {
      const user = findUser(params.username);
      const { id, rev } = saveUser(user);
      store.destroy('users', user._id);
      return [{ ok: true, id, rev }, couch.put({ ...couch.get(user._id), inactive: true, deletion_date: Date.now() })];
    });
    route('GET', '/api/v1/users-info', ({ query }) => {
      if (!query.role || !query.facility_id) throw new ApiError(400, 'Missing required query params: role and/or facility_id');
      let roles: string[];
      try {
        roles = [JSON.parse(query.role)].flat();
      } catch {
        roles = [query.role];
      }
      if (!isOffline(roles)) throw new ApiError(400, 'Provided role is not offline');
      const facilities = [query.facility_id].flat();
      const within = (d?: Doc) => facilities.some((f) => model.hasParent(d, f));
      const total = couch.all((d) => (model.isContact(d) ? within(d) : model.isReport(d) ? within(d.contact) : d.type === 'form' || d._id === 'settings')).length;
      return { total_docs: total, warn_docs: total, warn: total >= REPLICATION_LIMIT, limit: REPLICATION_LIMIT };
    });

    // ----------------------------------------------------------------- config
    route('GET', '/api/v1/settings', () => model.settings());
    route('PUT', '/api/v1/settings', ({ query, body }) => {
      const doc = couch.get('settings');
      const extend = (target: Doc, source: Doc): Doc => {
        for (const [k, v] of Object.entries(source)) target[k] = v && typeof v === 'object' && !Array.isArray(v) ? extend(target[k] ?? {}, v) : v;
        return target;
      };
      const next = query.overwrite ? { ...body } : query.replace ? { ...doc.settings, ...body } : extend(structuredClone(doc.settings), body);
      // Permissions the caller leaves out keep their defaults.
      next.permissions = { ...doc.settings.permissions, ...next.permissions };
      const updated = JSON.stringify(next) !== JSON.stringify(doc.settings);
      if (updated) couch.put({ ...doc, settings: next });
      return { success: true, updated };
    });
    const forms = () => couch.all((d) => d.type === 'form' && !d.internalId?.startsWith('contact:'));
    route('GET', '/api/v1/forms', () => forms().map((f) => `${f.internalId}.xml`));
    route('GET', '/api/v1/forms/:form', ({ params, reply }) => {
      const at = params.form.lastIndexOf('.');
      const [form, format] = at < 0 ? ['', params.form] : [params.form.slice(0, at), params.form.slice(at + 1)];
      if (!form) throw new ApiError(400, `Invalid form name (form="${form}", format="${format}")`);
      if (format !== 'xml') throw new ApiError(400, `Invalid file format (format="${format}")`);
      const doc = forms().find((f) => f.internalId === form);
      if (!doc) throw new ApiError(404, `Form not found: ${form} (${format})`);
      const file = couch.attachment(doc._id, 'xml');
      return reply.type(file.content_type).send(file.data);
    });

    // ------------------------------------------------------------- monitoring
    route('GET', '/api/info', () => ({ version: VERSION }));
    route('GET', '/api/deploy-info', () => couch.get('_design/medic').build_info);
    route('GET', '/setup/poll', () => ({ ready: true, handler: 'medic-api', version: VERSION, detail: 'All required services are running normally' }));
    route('GET', '/api/v2/monitoring', () => {
      const states = Object.values(MESSAGE_STATES).flat();
      const tasks = couch.all().flatMap((d) => tasksOf(d).map((t) => ({ state: t.state as string, at: new Date(t.state_history?.at(-1)?.timestamp ?? d.reported_date).valueOf() })));
      const total = (rows: typeof tasks) => {
        const n = (...s: string[]) => rows.filter((t) => s.includes(t.state)).length;
        return { due: n('pending', 'forwarded-to-gateway', 'received-by-gateway', 'forwarded-by-gateway'), scheduled: n('scheduled'), muted: n('muted'), failed: n('failed'), delivered: n('sent', 'delivered') };
      };
      const counts = (group: string[]) => Object.fromEntries(group.map((s) => [s, tasks.filter((t) => t.state === s).length]));
      const { db_name, doc_count, doc_del_count, update_seq, sizes } = couch.info();
      return {
        version: { app: VERSION, node: process.version, couchdb: '3.5.0' },
        couchdb: {
          medic: {
            name: db_name, update_sequence: Number.parseInt(update_seq, 10), doc_count, doc_del_count,
            fragmentation: sizes.file / sizes.active, sizes: { active: sizes.active, file: sizes.file }, view_indexes: [], nouveau_indexes: [],
          },
        },
        date: { current: Date.now(), uptime: (Date.now() - startedAt) / 1000 },
        sentinel: { backlog: 0 },
        messaging: {
          outgoing: {
            total: total(tasks.filter((t) => t.state === 'scheduled' || states.includes(t.state))),
            seven_days: total(tasks.filter((t) => t.at > Date.now() - 7 * 86_400_000)),
            last_hundred: { pending: counts(MESSAGE_STATES.pending), final: counts(MESSAGE_STATES.final), muted: counts(MESSAGE_STATES.muted) },
          },
        },
        outbound_push: { backlog: 0 },
        feedback: { count: 0 },
        conflict: { count: 0 },
        replication_limit: { count: 0 },
        connected_users: { count: users().length },
        replication_failure: { count: 0 },
      };
    });
    route('GET', '/api/v1/impact', () => {
      const tally = (keys: string[], label: string) => [...new Set(keys)].sort().map((k) => ({ [label]: k, count: keys.filter((x) => x === k).length }));
      const contacts = couch.all((d) => model.isContact(d)).map((d) => model.typeId(d)!);
      const reports = couch.all((d) => model.isReport(d)).map((d) => d.form as string);
      return { users: { count: users().length }, contacts: { count: contacts.length, by_type: tally(contacts, 'type') }, reports: { count: reports.length, by_form: tally(reports, 'form') } };
    });

    // ---------------------------------------------------------------- exports
    // cht-core streams every export except dhis and user-devices as a CSV
    // download (api/src/services/export-data.js: `format`), with the header and
    // row shape each mapper defines (api/src/services/export/*-mapper.js).
    const exporter = (query: Record<string, any>) => {
      const { filters, options } = nested(query);
      // A nested object the client could not put in a query string arrives as an empty value: no filter.
      const f: Doc = filters && typeof filters === 'object' ? filters : {};
      const human = options?.humanReadable === 'true';
      const from = Number.parseInt(f.date?.from, 10) || -Infinity;
      const to = Number.parseInt(f.date?.to, 10) || Infinity;
      return { f, date: (at?: number | string) => (at === undefined ? '' : human ? new Date(at).toISOString() : new Date(at).valueOf()), inRange: (d: Doc) => d.reported_date >= from && d.reported_date <= to };
    };
    const sendCsv = (reply: FastifyReply, type: string, header: string[], rows: unknown[][]) => {
      attachmentHeader(reply, type, 'csv');
      return header.join(',') + '\n' + rows.map(csvLine).join('');
    };
    route('GET', '/api/v2/export/reports', ({ query, reply }) => {
      const { f, date, inRange } = exporter(query);
      const codes = Object.values<Doc>(f.forms?.selected ?? {}).map((x) => x.code);
      const reports = couch
        .all((d) => model.isReport(d) && inRange(d) && (!codes.length || codes.includes(d.form)))
        .filter((d) => !f.search || model.freetext([d], f.search).length)
        .map((d) => ({ ...d, contact: d.contact?._id ? model.hydrate(couch.find(d.contact._id) ?? d.contact) : d.contact }) as Doc);
      const exported = couch.all((d) => model.isReport(d) && (!codes.length || codes.includes(d.form)));
      const columns = [...new Set(exported.flatMap((r) => Object.keys(flatten(r.fields ?? {}))))].sort();
      const header = [
        '_id', 'form', 'patient_id', 'reported_date', 'from',
        'contact.name', 'contact.parent.name', 'contact.parent.parent.name', 'contact.parent.parent.parent.name', ...columns,
      ];
      return sendCsv(reply, 'reports', header, reports.map((r) => [
        r._id, r.form, r.patient_id, date(r.reported_date), r.from,
        r.contact?.name, r.contact?.parent?.name, r.contact?.parent?.parent?.name, r.contact?.parent?.parent?.parent?.name,
        ...columns.map((c) => flatten(r.fields ?? {})[c]),
      ]));
    });
    route('GET', '/api/v2/export/contacts', ({ query, reply }) => {
      const { f } = exporter(query);
      const all = couch.all((d) => model.isContact(d));
      const contacts = f.search ? model.freetext(all, f.search) : all;
      const header = ['id', 'rev', 'name', 'patient_id', 'type', 'contact_type', 'place_id'];
      return sendCsv(reply, 'contacts', header, contacts.map((c) => [c._id, c._rev, c.name, c.patient_id, c.type, c.contact_type, c.place_id]));
    });
    // Every document with outgoing messages, whatever the filters: the server ignores them here.
    route('GET', '/api/v2/export/messages', ({ query, reply }) => {
      const { date } = exporter(query);
      const states = ['received', 'scheduled', 'pending', 'sent', 'cleared', 'muted'];
      const header = ['id', 'patient_id', 'reported_date', 'from', 'type', 'state', ...states, 'message_id', 'sent_by', 'to_phone', 'content'];
      const rows = couch.all((d) => tasksOf(d).length > 0).flatMap((d) => {
        const incoming = d.sms_message?.message
          ? [{ type: 'Message', state: 'received', state_history: [{ state: 'received', timestamp: d.reported_date }], messages: [{ sent_by: d.from, message: d.sms_message.message }] }]
          : [];
        return [...tasksOf(d), ...incoming].flatMap((t: Doc) => {
          const at = (state: string) => t.state_history?.findLast((h: Doc) => h.state === state)?.timestamp;
          return (t.messages ?? []).map((m: Doc) => [
            d._id, d.patient_id ?? model.hydrate(d).patient?.patient_id, date(d.reported_date), d.from, t.type ?? 'Task Message', t.state,
            ...states.map((s) => date(at(s))), m.uuid, m.sent_by, m.to, m.message,
          ]);
        });
      });
      return sendCsv(reply, 'messages', header, rows);
    });
    // A month of targets, summed to the DHIS2 org unit of each owner or an ancestor.
    route('GET', '/api/v2/export/dhis', ({ query, reply }) => {
      const { f } = exporter(query);
      const { dataSet, orgUnit } = f;
      const from = Number.parseInt(f.date?.from, 10);
      if (!dataSet) throw new ApiError(400, 'filter "dataSet" is required');
      if (!from) throw new ApiError(400, 'filter "from" is required');
      const settings = model.settings();
      if (!settings.dhis_data_sets?.some((d: Doc) => d.id === dataSet)) throw new ApiError(400, `dataSet "${dataSet}" is not defined`);
      const definitions: Doc[] = settings.tasks.targets.items.filter((t: Doc) => t.dhis?.dataElement && (!t.dhis.dataSet || t.dhis.dataSet === dataSet));
      const month = new Date(from).toISOString().slice(0, 7);
      const unitsOf = (doc?: Doc): string[] => {
        const units: string[] = [];
        for (let p = doc; p; p = p.parent) {
          for (const d of [couch.find(p._id)?.dhis ?? []].flat()) if (d.orgUnit && (!orgUnit || d.orgUnit === orgUnit) && (!d.dataSet || d.dataSet === dataSet)) units.push(d.orgUnit);
        }
        return units;
      };
      const totals = new Map<string, Doc[]>();
      for (const c of couch.all((d) => !!d.dhis)) {
        for (const unit of unitsOf({ _id: c._id })) {
          totals.set(unit, definitions.map(({ dhis: { dataSet: _set, ...rest } }) => ({ ...rest, orgUnit: unit, value: 0 })));
        }
      }
      for (const target of couch.all((d) => isTarget(d) && d.reporting_period === month)) {
        for (const unit of unitsOf(couch.find(target.owner))) {
          for (const t of target.targets as Doc[]) {
            const i = definitions.findIndex((d) => d.id === t.id);
            if (i >= 0) totals.get(unit)![i].value += t.value.total;
          }
        }
      }
      attachmentHeader(reply, 'dhis', 'json');
      return { dataSet, completeDate: new Date().toISOString().slice(0, 10), period: month.replace('-', ''), dataValues: [...totals.values()].flat() };
    });

    // ---------------------------------------------------------- bulk documents
    const hydrate = (ids: unknown) => {
      if (!Array.isArray(ids)) throw new CouchError(400, 'bad_request', '`doc_ids` parameter must be a json array.');
      return ids.map((id) => {
        const doc = couch.find(id);
        return doc ? { id, doc: model.hydrate(doc) } : { id, error: 'not_found' };
      });
    };
    const parsed = (value: unknown) => {
      try {
        return JSON.parse(String(value));
      } catch {
        return value;
      }
    };
    route('GET', '/api/v1/hydrate', ({ query }) => hydrate(parsed(query.doc_ids)));
    route('POST', '/api/v1/hydrate', ({ body }) => hydrate(body.doc_ids));
    route('POST', '/api/v1/bulk-delete', ({ body }) => {
      const docs = (body.docs ?? []).map((d: Doc) => couch.find(d._id)).filter(Boolean) as Doc[];
      const out: unknown[] = [];
      for (let i = 0; i < docs.length; i += 50) out.push(docs.slice(i, i + 50).map((d) => couch.remove(d._id, d._rev)));
      return out;
    });

    // -------------------------------------------------- CouchDB behind the API
    const written = (reply: FastifyReply, ack: Doc, status = 201) => {
      reply.code(status).header('etag', `"${ack.rev}"`);
      return ack;
    };
    // A real server redirects GET /medic to /medic/ first; both answer here.
    route('GET', '/medic', () => couch.info());
    route('POST', '/medic', ({ body, reply }) => written(reply, couch.put(body)));
    route('GET', '/medic/_changes', ({ query }) => couch.changes(query));
    route('POST', '/medic/_changes', ({ query, body }) => couch.changes(query, body));
    route('GET', '/medic/_all_docs', ({ query }) => couch.allDocs(query));
    route('POST', '/medic/_all_docs', ({ query, body }) => couch.allDocs({ ...query, ...body }));
    route('POST', '/medic/_find', ({ body }) => couch.mango(body));
    route('GET', '/medic/_design/:ddoc/_view/:view', ({ params, query }) => couch.view(params.ddoc, params.view, query));
    route('POST', '/medic/_design/:ddoc/_view/:view', ({ params, query, body }) => couch.view(params.ddoc, params.view, { ...query, ...body }));
    route('POST', '/medic/_bulk_docs', ({ body, reply }) => {
      if (!body.docs) throw new CouchError(400, 'bad_request', 'POST body must include `docs` parameter.');
      if (!Array.isArray(body.docs)) throw new CouchError(400, 'bad_request', '`docs` parameter must be an array.');
      reply.code(201);
      return body.docs.map((doc: Doc) => {
        try {
          return couch.put(doc);
        } catch (err) {
          if (err instanceof CouchError) return { id: doc._id, error: err.error, reason: err.reason };
          throw err;
        }
      });
    });
    route('POST', '/medic/_bulk_get', ({ body }) => {
      if (!Array.isArray(body.docs)) throw new CouchError(400, 'bad_request', 'Missing JSON list of \'docs\'.');
      return {
        results: body.docs.map(({ id, rev }: Doc) => {
          const doc = couch.find(id);
          const ok = doc && (!rev || rev === doc._rev);
          return { id, docs: [ok ? { ok: couch.wire(doc) } : { error: { id, rev: rev ?? 'undefined', error: 'not_found', reason: 'missing' } }] };
        }),
      };
    });

    // Documents a client keeps to itself: no feed entry, no _all_docs row, a bare counter as revision.
    const local = (id: string) => store.get('local', `_local/${id}`);
    route('GET', '/medic/_local/:docId', ({ params }) => {
      const doc = local(params.docId);
      if (!doc) throw new CouchError(404, 'not_found', 'missing');
      return doc;
    });
    route('PUT', '/medic/_local/:docId', ({ params, body, reply }) => {
      const _id = `_local/${params.docId}`;
      const rev = `0-${(Number(local(params.docId)?._rev.slice(2)) || 0) + 1}`;
      store.replace('local', _id, { ...body, _id, _rev: rev });
      return written(reply, { ok: true, id: _id, rev });
    });

    // Static _changes/_bulk_docs/... are registered above and win over :docId.
    route('GET', '/medic/:docId', ({ params }) => couch.wire(couch.get(params.docId)));
    route('PUT', '/medic/:docId', ({ params, query, body, reply }) =>
      written(reply, couch.put({ ...body, _id: params.docId, ...(query.rev ? { _rev: query.rev } : {}) }))
    );
    route('DELETE', '/medic/:docId', ({ params, query, req, reply }) =>
      written(reply, couch.remove(params.docId, query.rev ?? (req.headers['if-match'] as string)?.replace(/"/g, '')), 200)
    );
    route('GET', '/medic/:docId/:attachment', ({ params, reply }) => {
      const file = couch.attachment(params.docId, params.attachment);
      return reply.type(file.content_type).send(file.data);
    });
    route('PUT', '/medic/:docId/:attachment', ({ params, query, req, reply }) => {
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? ''));
      return written(reply, couch.attach(params.docId, params.attachment, req.headers['content-type'] ?? 'application/octet-stream', data, query.rev));
    });

    const basicUser = (req: FastifyRequest) => {
      const [scheme, value] = (req.headers.authorization ?? '').split(' ');
      return scheme === 'Basic' ? Buffer.from(value ?? '', 'base64').toString().split(':')[0] || null : null;
    };
    const rolesOf = (name: string | null): string[] => (name ? store.get('users', USER + name)?.roles ?? ['_admin'] : []);
    route('GET', '/_session', ({ req }) => {
      const name = basicUser(req);
      return { ok: true, userCtx: { name, roles: rolesOf(name) }, info: { authentication_handlers: ['cookie', 'default'], ...(name ? { authenticated: 'default' } : {}) } };
    });
    route('POST', '/_session', ({ body, reply }) => {
      if (!body.name || !body.password) throw new CouchError(401, 'unauthorized', 'Name or password is incorrect.');
      reply.header('set-cookie', `AuthSession=${Buffer.from(`${body.name}:${Date.now().toString(16)}`).toString('base64url')}; Version=1; Path=/; HttpOnly`);
      return { ok: true, name: body.name, roles: rolesOf(body.name) };
    });
  },

  seed,
};

export default plugin;
