import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';
import {
  type Rec,
  bodyOf,
  crud,
  hexId,
  invalid,
  isEmail,
  keyOf,
  missing,
  nextId,
  noContent,
  notFound,
  nowIso,
  page,
  params,
  problem,
  query,
  scoped,
  subscriberHash,
} from './shared.js';

/**
 * Audiences (`/lists`): members, tags and segments, notes, events, merge
 * fields, interest groups and webhooks.
 *
 * A tag is a static segment, as in Mailchimp: tagging a member and adding them
 * to the segment are the same thing, so a member's `tags` and a segment's
 * `member_count` are both read from the segment's `hashes`, which responses
 * leave out.
 */

/** Resolve a `subscriber_hash` path value: the MD5 hash, the email address itself, or a contact_id. */
export function findMember(store: DataStore, listId: string, ref: string): Rec | undefined {
  const id = ref.includes('@') ? subscriberHash(ref) : ref;
  return store.get('members', keyOf({ list_id: listId }, id)) ?? store.list('members', (m) => m.list_id === listId && m.contact_id === ref)[0];
}

const tagsOf = (store: DataStore, member: Rec): Rec[] =>
  store
    .list('segments', (s) => s.type === 'static' && s.list_id === member.list_id && s.hashes.includes(member.id))
    .map((s) => ({ id: s.id, name: s.name }));

/** A member as the API returns it: the stored record plus its name, tags and latest note. */
export function memberView(store: DataStore, member: Rec): Rec {
  const tags = tagsOf(store, member);
  const note = scoped(store, 'notes', { list_id: member.list_id, email_id: member.id }).at(-1);
  const { FNAME, LNAME } = member.merge_fields ?? {};
  return {
    ...member,
    full_name: [FNAME, LNAME].filter(Boolean).join(' '),
    tags_count: tags.length,
    tags,
    ...(note ? { last_note: { note_id: note.id, created_at: note.created_at, created_by: note.created_by, note: note.note } } : {}),
  };
}

/** Does a member meet a saved segment's conditions? Only merge field text conditions are modelled; others match nobody. */
function meets(member: Rec, options: Rec | undefined): boolean {
  const conditions: Rec[] = options?.conditions ?? [];
  const test = (c: Rec): boolean => {
    if (c.condition_type !== 'TextMerge') return false;
    const actual = String(member.merge_fields?.[c.field] ?? '').toLowerCase();
    const wanted = String(c.value ?? '').toLowerCase();
    if (c.op === 'is') return actual === wanted;
    if (c.op === 'not') return actual !== wanted;
    if (c.op === 'contains') return actual.includes(wanted);
    if (c.op === 'starts') return actual.startsWith(wanted);
    if (c.op === 'blank') return actual === '';
    if (c.op === 'blank_not') return actual !== '';
    return false;
  };
  return conditions.length > 0 && (options?.match === 'any' ? conditions.some(test) : conditions.every(test));
}

/** Subscribed members of a segment (or, without one, of the whole audience). */
export function segmentMembers(store: DataStore, listId: string, segment?: Rec): Rec[] {
  const active = store.list('members', (m) => m.list_id === listId && m.status === 'subscribed');
  if (!segment) return active;
  return active.filter((m) => (segment.type === 'static' ? segment.hashes.includes(m.id) : meets(m, segment.options)));
}

function segmentView(store: DataStore, segment: Rec): Rec {
  const { hashes: _hashes, ...rest } = segment;
  return { ...rest, member_count: segmentMembers(store, segment.list_id, segment).length };
}

export function listView(store: DataStore, list: Rec): Rec {
  const members = store.list('members', (m) => m.list_id === list.id);
  const count = (status: string) => members.filter((m) => m.status === status).length;
  const sent = store.list('campaigns', (c) => c.status === 'sent' && c.recipients?.list_id === list.id);
  return {
    ...list,
    stats: {
      member_count: count('subscribed'),
      total_contacts: members.length,
      unsubscribe_count: count('unsubscribed'),
      cleaned_count: count('cleaned'),
      campaign_count: sent.length,
      merge_field_count: scoped(store, 'mergeFields', { list_id: list.id }).length,
      ...(sent.length ? { campaign_last_sent: sent.map((c) => c.send_time).sort().at(-1) } : {}),
    },
  };
}

function newSegment(store: DataStore, listId: string, name: string, extra: Rec = {}): Rec {
  const now = nowIso();
  const segment = {
    id: nextId(store, 'segments', 'id', 50001),
    name,
    type: 'static',
    created_at: now,
    updated_at: now,
    list_id: listId,
    hashes: [],
    ...extra,
  };
  return store.create('segments', keyOf({ list_id: listId }, segment.id), segment);
}

const setHashes = (store: DataStore, segment: Rec, hashes: string[]) =>
  store.update('segments', keyOf({ list_id: segment.list_id }, segment.id), { hashes, updated_at: nowIso() });

/** Turn tags on or off for a member, creating a tag the audience doesn't have yet. */
function applyTags(store: DataStore, member: Rec, tags: { name: string; active: boolean }[]): void {
  for (const { name, active } of tags) {
    const existing = store.list('segments', (s) => s.type === 'static' && s.list_id === member.list_id && s.name === name)[0];
    if (!existing && !active) continue;
    const segment = existing ?? newSegment(store, member.list_id, name);
    const others = segment.hashes.filter((h: string) => h !== member.id);
    setHashes(store, segment, active ? [...others, member.id] : others);
  }
}

const STATUSES = ['subscribed', 'unsubscribed', 'cleaned', 'pending', 'transactional'];

function memberErrors(body: Rec, statusField = 'status'): { field: string; message: string }[] {
  const errors = [];
  if (!isEmail(body.email_address)) errors.push({ field: 'email_address', message: 'Please provide a valid email address.' });
  if (!STATUSES.includes(body[statusField])) {
    errors.push({ field: statusField, message: `Value must be one of: ${STATUSES.join(', ')}.` });
  }
  return errors;
}

/** Fields of a member a request may set. */
const MEMBER_FIELDS = ['email_type', 'status', 'interests', 'language', 'vip', 'location', 'marketing_permissions', 'ip_signup', 'timestamp_signup', 'ip_opt', 'timestamp_opt'];

function memberPatch(body: Rec, before?: Rec): Rec {
  const patch: Rec = { last_changed: nowIso() };
  for (const f of MEMBER_FIELDS) if (body[f] !== undefined) patch[f] = body[f];
  if (body.interests) patch.interests = { ...before?.interests, ...body.interests };
  // Merge fields sent are set; the rest keep their values.
  patch.merge_fields = { ...before?.merge_fields, ...body.merge_fields };
  return patch;
}

/** Add a member, or re-subscribe an archived one. Tags in the body are names. */
export function saveMember(store: DataStore, listId: string, body: Rec, before?: Rec): Rec {
  const id = before?.id ?? subscriberHash(body.email_address);
  const now = nowIso();
  const member = {
    id,
    email_address: body.email_address,
    unique_email_id: hexId(),
    contact_id: hexId(32),
    web_id: nextId(store, 'members', 'web_id', 700001),
    email_type: 'html',
    status: 'subscribed',
    interests: {},
    stats: { avg_open_rate: 0, avg_click_rate: 0 },
    timestamp_opt: now,
    date_added: now,
    member_rating: 2,
    language: '',
    vip: false,
    source: 'API - Generic',
    list_id: listId,
    ...before,
    ...memberPatch(body, before),
  };
  store.replace('members', keyOf({ list_id: listId }, id), member);
  if (Array.isArray(body.tags)) {
    applyTags(store, member, body.tags.map((t: any) => ({ name: typeof t === 'string' ? t : t.name, active: t.status !== 'inactive' })));
  }
  return member;
}

const forgotten = (store: DataStore, listId: string, email: string) =>
  store.get('forgotten', keyOf({ list_id: listId }, subscriberHash(email))) !== undefined;

export function registerAudiences(app: FastifyInstance, store: DataStore): void {
  const list = (req: FastifyRequest): Rec | undefined => store.get('lists', params(req).id);
  const noList = (req: FastifyRequest, reply: FastifyReply) => (list(req) ? undefined : notFound(reply));
  const byList = (p: Record<string, string>) => ({ list_id: p.id });
  const view = (m: Rec) => memberView(store, m);

  /** The member a route addresses, or undefined with a 404 body in `error`. */
  const member = (req: FastifyRequest, reply: FastifyReply): { found?: Rec; error?: Rec } => {
    const found = findMember(store, params(req).id, params(req).hash);
    return found ? { found } : { error: notFound(reply) };
  };
  const segment = (req: FastifyRequest): Rec | undefined => store.get('segments', keyOf(byList(params(req)), params(req).segmentId));

  // --- Audiences ---
  crud(app, store, {
    base: '/3.0/lists',
    idParam: 'id',
    collection: 'lists',
    listKey: 'lists',
    ops: ['list', 'get', 'create', 'patch', 'delete'],
    required: ['name', 'contact', 'permission_reminder', 'campaign_defaults'],
    check: (body) => (typeof body.email_type_option === 'boolean' ? [] : [{ field: 'email_type_option', message: 'This value should be of type boolean.' }]),
    build: (body) => ({
      id: hexId(),
      web_id: nextId(store, 'lists', 'web_id', 100001),
      use_archive_bar: false,
      notify_on_subscribe: '',
      notify_on_unsubscribe: '',
      date_created: nowIso(),
      list_rating: 0,
      visibility: 'prv',
      double_optin: false,
      has_welcome: false,
      marketing_permissions: false,
      modules: [],
      ...body,
    }),
    // ?email= finds the audiences a contact is on.
    filter: (req, l) => {
      const { email } = query(req);
      return !email || ['subscribed', 'unsubscribed', 'cleaned', 'pending'].includes(findMember(store, l.id, email)?.status);
    },
    view: (l) => listView(store, l),
    envelope: () => ({ constraints: { may_create: true, max_instances: 100, current_total_instances: store.count('lists') } }),
  });

  // upsertMembers (SDK batchListMembers): add or update up to 500 members.
  app.post('/3.0/lists/:id', async (req, reply) => {
    const listId = params(req).id;
    if (!list(req)) return notFound(reply);
    const { members, update_existing } = bodyOf(req);
    if (!Array.isArray(members)) return invalid(reply, [{ field: 'members', message: 'This value should be of type array.' }]);
    if (members.length > 500) return invalid(reply, [{ field: 'members', message: 'This collection should contain 500 elements or less.' }]);
    const created: Rec[] = [];
    const updated: Rec[] = [];
    const errors: Rec[] = [];
    for (const m of members as Rec[]) {
      const fail = (error: string, error_code: string, field = '', field_message = '') =>
        errors.push({ email_address: String(m.email_address ?? ''), error, error_code, field, field_message });
      if (!isEmail(m.email_address)) {
        fail('Please provide a valid email address.', 'ERROR_GENERIC', 'email_address', 'Please provide a valid email address.');
        continue;
      }
      if (forgotten(store, listId, m.email_address)) {
        fail(`${m.email_address} was permanently deleted and cannot be re-imported. The contact must re-subscribe to get back on the list.`, 'ERROR_GENERIC');
        continue;
      }
      const before = findMember(store, listId, m.email_address);
      if (before && before.status !== 'archived' && !update_existing) {
        fail(
          `${m.email_address} is already a list member, do you want to update? please provide update_existing:true in the request body`,
          'ERROR_CONTACT_EXISTS'
        );
        continue;
      }
      const saved = view(saveMember(store, listId, m, before));
      (before ? updated : created).push(saved);
    }
    return {
      new_members: created,
      updated_members: updated,
      errors,
      total_created: created.length,
      total_updated: updated.length,
      error_count: errors.length,
    };
  });

  // Growth by month and activity by day are seeded figures.
  crud(app, store, { base: '/3.0/lists/:id/growth-history', idParam: 'month', collection: 'growthHistory', listKey: 'history', idField: 'month', ops: ['list'], scope: byList, parent: noList, envelope: (s) => s });
  app.get('/3.0/lists/:id/activity', async (req, reply) => {
    if (!list(req)) return notFound(reply);
    const days = scoped(store, 'listActivity', byList(params(req)));
    return { activity: page(req, days).map(({ list_id: _l, ...d }) => d), list_id: params(req).id, total_items: days.length };
  });

  // --- Members ---
  app.get('/3.0/lists/:id/members', async (req, reply) => {
    if (!list(req)) return notFound(reply);
    const q = query(req);
    const all = scoped(store, 'members', byList(params(req))).filter(
      (m) =>
        // Archived members are listed only when asked for.
        (q.status ? m.status === q.status : m.status !== 'archived') &&
        (!q.email_type || m.email_type === q.email_type) &&
        (!q.vip_only || q.vip_only !== 'true' || m.vip) &&
        (!q.since_last_changed || m.last_changed >= new Date(q.since_last_changed).toISOString()) &&
        (!q.before_last_changed || m.last_changed <= new Date(q.before_last_changed).toISOString())
    );
    return { members: page(req, all).map(view), list_id: params(req).id, total_items: all.length };
  });

  // addMember
  app.post('/3.0/lists/:id/members', async (req, reply) => {
    const listId = params(req).id;
    if (!list(req)) return notFound(reply);
    const body = bodyOf(req);
    const errors = memberErrors(body);
    if (errors.length) return invalid(reply, errors);
    if (forgotten(store, listId, body.email_address)) {
      return problem(reply, 400, 'Forgotten Email Not Subscribed', `${body.email_address} was permanently deleted and cannot be re-imported. The contact must re-subscribe to get back on the list.`);
    }
    const before = findMember(store, listId, body.email_address);
    if (before && before.status !== 'archived') {
      return problem(reply, 400, 'Member Exists', `${body.email_address} is already a list member. Use PUT to insert or update list members.`);
    }
    return view(saveMember(store, listId, body, before));
  });

  app.get('/3.0/lists/:id/members/:hash', async (req, reply) => {
    const { found, error } = member(req, reply);
    return found ? view(found) : error;
  });

  // updateMember
  app.patch('/3.0/lists/:id/members/:hash', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const { tags: _tags, ...body } = bodyOf(req);
    return view(saveMember(store, found.list_id, body, found));
  });

  // Add or update one member. A new one takes `status_if_new` (or `status`).
  app.put('/3.0/lists/:id/members/:hash', async (req, reply) => {
    if (!list(req)) return notFound(reply);
    const listId = params(req).id;
    const body = bodyOf(req);
    const before = findMember(store, listId, params(req).hash);
    if (before) return view(saveMember(store, listId, body, before));
    const errors = memberErrors({ ...body, status_if_new: body.status_if_new ?? body.status }, 'status_if_new');
    if (errors.length) return invalid(reply, errors);
    return view(saveMember(store, listId, { ...body, status: body.status ?? body.status_if_new }));
  });

  // archiveMember: the member stays, with status `archived`.
  app.delete('/3.0/lists/:id/members/:hash', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    if (found.status === 'archived') return problem(reply, 405, 'Method Not Allowed', 'This list member cannot be removed. Please contact support.');
    store.update('members', keyOf({ list_id: found.list_id }, found.id), { status: 'archived', last_changed: nowIso() });
    return noContent(reply);
  });

  // deleteMember: gone for good; the email can't be added back through the API.
  app.post('/3.0/lists/:id/members/:hash/actions/delete-permanent', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const key = keyOf({ list_id: found.list_id }, found.id);
    store.destroy('members', key);
    store.replace('forgotten', key, { list_id: found.list_id, id: found.id });
    for (const s of store.list('segments', (x) => x.hashes?.includes(found.id))) setHashes(store, s, s.hashes.filter((h: string) => h !== found.id));
    return noContent(reply);
  });

  // --- Tags ---
  app.get('/3.0/lists/:id/members/:hash/tags', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const tags = tagsOf(store, found);
    return { tags: page(req, tags), total_items: tags.length };
  });

  // updateMemberTags
  app.post('/3.0/lists/:id/members/:hash/tags', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const { tags } = bodyOf(req);
    if (!Array.isArray(tags)) return invalid(reply, [{ field: 'tags', message: 'This value should be of type array.' }]);
    applyTags(store, found, tags.map((t: Rec) => ({ name: t.name, active: t.status !== 'inactive' })));
    return noContent(reply);
  });

  app.get('/3.0/lists/:id/tag-search', async (req, reply) => {
    if (!list(req)) return notFound(reply);
    const name = (query(req).name ?? '').toLowerCase();
    const tags = scoped(store, 'segments', byList(params(req))).filter((s) => s.type === 'static' && s.name.toLowerCase().startsWith(name));
    return { tags: tags.map((s) => ({ id: s.id, name: s.name })), total_items: tags.length };
  });

  // --- Segments ---
  const hashesFor = (listId: string, emails: any[]) => emails.map((e) => findMember(store, listId, String(e))?.id).filter((h): h is string => !!h);
  crud(app, store, {
    base: '/3.0/lists/:id/segments',
    idParam: 'segmentId',
    collection: 'segments',
    listKey: 'segments',
    ops: ['list', 'get', 'create', 'patch', 'delete'],
    scope: byList,
    parent: noList,
    required: ['name'],
    // `static_segment` makes a tag from emails already in the audience; `options` makes a saved segment.
    build: (body, scope) =>
      newSegment(store, scope.list_id, body.name, body.options && !body.static_segment ? { type: 'saved', options: body.options } : { hashes: hashesFor(scope.list_id, body.static_segment ?? []) }),
    change: (body, before) => ({
      name: body.name ?? before.name,
      ...(body.options ? { options: body.options } : {}),
      ...(body.static_segment ? { hashes: hashesFor(before.list_id, body.static_segment) } : {}),
      updated_at: nowIso(),
    }),
    filter: (req, s) => !query(req).type || s.type === query(req).type,
    view: (s) => segmentView(store, s),
    envelope: (s) => s,
  });

  // tagMembers (SDK batchSegmentMembers): add and remove members of a static segment.
  app.post('/3.0/lists/:id/segments/:segmentId', async (req, reply) => {
    const seg = segment(req);
    if (!seg) return notFound(reply);
    if (seg.type !== 'static') return problem(reply, 400, 'Bad Request', 'Members can only be added to or removed from a static segment.');
    const { members_to_add = [], members_to_remove = [] } = bodyOf(req);
    const added: Rec[] = [];
    const removed: Rec[] = [];
    const absent: string[] = [];
    let hashes: string[] = seg.hashes;
    for (const email of members_to_add as string[]) {
      const m = findMember(store, seg.list_id, String(email));
      if (!m) absent.push(String(email));
      else if (!hashes.includes(m.id)) {
        hashes = [...hashes, m.id];
        added.push(m);
      }
    }
    for (const email of members_to_remove as string[]) {
      const m = findMember(store, seg.list_id, String(email));
      if (!m || !hashes.includes(m.id)) absent.push(String(email));
      else {
        hashes = hashes.filter((h) => h !== m.id);
        removed.push(m);
      }
    }
    setHashes(store, seg, hashes);
    return {
      members_added: added.map(view),
      members_removed: removed.map(view),
      errors: absent.length ? [{ email_addresses: absent, error: 'Email address does not exist in the audience or segment.' }] : [],
      total_added: added.length,
      total_removed: removed.length,
      error_count: absent.length,
    };
  });

  app.get('/3.0/lists/:id/segments/:segmentId/members', async (req, reply) => {
    const seg = segment(req);
    if (!seg) return notFound(reply);
    const all = segmentMembers(store, seg.list_id, seg);
    return { members: page(req, all).map(view), total_items: all.length };
  });

  app.post('/3.0/lists/:id/segments/:segmentId/members', async (req, reply) => {
    const seg = segment(req);
    if (!seg || seg.type !== 'static') return notFound(reply);
    const m = findMember(store, seg.list_id, String(bodyOf(req).email_address ?? ''));
    if (!m) return invalid(reply, [{ field: 'email_address', message: 'The email address must already be in the audience.' }]);
    if (!seg.hashes.includes(m.id)) setHashes(store, seg, [...seg.hashes, m.id]);
    return view(m);
  });

  app.delete('/3.0/lists/:id/segments/:segmentId/members/:hash', async (req, reply) => {
    const seg = segment(req);
    const m = seg && findMember(store, seg.list_id, params(req).hash);
    if (!seg || !m || !seg.hashes?.includes(m.id)) return notFound(reply);
    setHashes(store, seg, seg.hashes.filter((h: string) => h !== m.id));
    return noContent(reply);
  });

  // --- Events ---
  app.get('/3.0/lists/:id/members/:hash/events', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const all = scoped(store, 'events', { list_id: found.list_id, email_id: found.id });
    return { events: page(req, all).map(({ occurred_at, name, properties }) => ({ occurred_at, name, properties })), total_items: all.length };
  });

  app.post('/3.0/lists/:id/members/:hash/events', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const { name, properties, occurred_at } = bodyOf(req);
    if (typeof name !== 'string' || name.length < 2 || name.length > 30) {
      return invalid(reply, [{ field: 'name', message: 'Event names must be between 2 and 30 characters.' }]);
    }
    store.create('events', undefined, { list_id: found.list_id, email_id: found.id, name, properties: properties ?? {}, occurred_at: occurred_at ?? nowIso() });
    return noContent(reply);
  });

  // --- Notes ---
  const noteScope = (req: FastifyRequest) => ({ list_id: params(req).id, email_id: findMember(store, params(req).id, params(req).hash)?.id ?? '' });
  const noteKey = (req: FastifyRequest) => keyOf(noteScope(req), params(req).noteId);

  app.get('/3.0/lists/:id/members/:hash/notes', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const all = scoped(store, 'notes', noteScope(req));
    return { notes: page(req, all), email_id: found.id, list_id: found.list_id, total_items: all.length };
  });

  app.post('/3.0/lists/:id/members/:hash/notes', async (req, reply) => {
    const { found, error } = member(req, reply);
    if (!found) return error;
    const text = bodyOf(req).note;
    if (typeof text !== 'string' || !text || text.length > 1000) {
      return invalid(reply, [{ field: 'note', message: 'Notes must be between 1 and 1000 characters.' }]);
    }
    const id = nextId(store, 'notes', 'id', 301);
    const note = {
      id,
      created_at: nowIso(),
      created_by: 'OpenFn Mocker',
      updated_at: nowIso(),
      note: text,
      list_id: found.list_id,
      email_id: found.id,
      contact_id: found.contact_id,
    };
    return store.create('notes', keyOf(noteScope(req), id), note);
  });

  app.patch('/3.0/lists/:id/members/:hash/notes/:noteId', async (req, reply) => {
    const errors = missing(bodyOf(req), ['note']);
    if (errors.length) return invalid(reply, errors);
    return store.update('notes', noteKey(req), { note: bodyOf(req).note, updated_at: nowIso() }) ?? notFound(reply);
  });

  app.delete('/3.0/lists/:id/members/:hash/notes/:noteId', async (req, reply) =>
    store.destroy('notes', noteKey(req)) ? noContent(reply) : notFound(reply)
  );

  // --- Merge fields ---
  crud(app, store, {
    base: '/3.0/lists/:id/merge-fields',
    idParam: 'mergeId',
    idField: 'merge_id',
    collection: 'mergeFields',
    listKey: 'merge_fields',
    ops: ['list', 'create', 'patch', 'delete'],
    scope: byList,
    parent: noList,
    required: ['name', 'type'],
    build: (body, scope) => {
      const merge_id = nextId(store, 'mergeFields', 'merge_id');
      return {
        merge_id,
        tag: `MMERGE${merge_id}`,
        required: false,
        default_value: '',
        public: false,
        display_order: scoped(store, 'mergeFields', scope).length + 2,
        options: {},
        help_text: '',
        ...body,
        ...scope,
      };
    },
    envelope: (s) => s,
  });

  // --- Interest groups ---
  crud(app, store, {
    base: '/3.0/lists/:id/interest-categories',
    idParam: 'categoryId',
    collection: 'interestCategories',
    listKey: 'categories',
    ops: ['list', 'create'],
    scope: byList,
    parent: noList,
    required: ['title', 'type'],
    build: (body, scope) => ({ id: hexId(), display_order: 0, ...body, ...scope }),
    envelope: (s) => s,
  });
  crud(app, store, {
    base: '/3.0/lists/:id/interest-categories/:categoryId/interests',
    idParam: 'interestId',
    collection: 'interests',
    listKey: 'interests',
    ops: ['list', 'create'],
    scope: (p) => ({ list_id: p.id, category_id: p.categoryId }),
    parent: (req, reply) => (store.get('interestCategories', `${params(req).id}/${params(req).categoryId}`) ? undefined : notFound(reply)),
    required: ['name'],
    build: (body, scope) => ({ id: hexId(), display_order: 0, ...body, ...scope }),
    view: (i) => ({ ...i, subscriber_count: String(store.list('members', (m) => m.list_id === i.list_id && m.interests?.[i.id]).length) }),
    envelope: (s) => s,
  });

  // --- Webhooks (recorded, never fired) ---
  crud(app, store, {
    base: '/3.0/lists/:id/webhooks',
    idParam: 'webhookId',
    collection: 'webhooks',
    listKey: 'webhooks',
    ops: ['list', 'create', 'delete'],
    scope: byList,
    parent: noList,
    check: (body) => (/^https?:\/\//.test(body.url ?? '') ? [] : [{ field: 'url', message: 'Please provide a valid URL.' }]),
    build: (body, scope) => ({
      id: hexId(),
      url: body.url,
      events: { subscribe: false, unsubscribe: false, profile: false, cleaned: false, upemail: false, campaign: false, ...body.events },
      sources: { user: false, admin: false, api: false, ...body.sources },
      signing_enabled: true,
      ...scope,
    }),
    onCreate: () => ({ signing_secret: hexId(32) }),
    envelope: (s) => s,
  });

  // --- Search ---
  app.get('/3.0/search-members', async (req, reply) => {
    const q = (query(req).query ?? '').trim().toLowerCase();
    if (!q) return invalid(reply, [{ field: 'query', message: 'This value should not be blank.' }]);
    const pool = store.list('members', (m) => m.status !== 'archived' && (!query(req).list_id || m.list_id === query(req).list_id));
    const exact = pool.filter((m) => m.email_address.toLowerCase() === q);
    const partial = pool.filter((m) => !exact.includes(m) && [m.email_address, ...Object.values(m.merge_fields ?? {})].join(' ').toLowerCase().includes(q));
    const result = (members: Rec[]) => ({ members: members.slice(0, 30).map(view), total_items: members.length });
    return { exact_matches: result(exact), full_search: result([...exact, ...partial]) };
  });
}
