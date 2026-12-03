import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DataStore } from '../../store.js';

/**
 * The record sub-resources and instance surfaces of Primero's v2 API beyond
 * the adaptor's named operations, which `http.get` / `http.post` /
 * `http.patch` reach (openfn-api-specs primero, 224 ops):
 *
 *   - case incidents   cases/:id/incidents (list, link existing by
 *                      data.incident_ids → 204), cases/:id/incidents/new
 *   - attachments      cases/:id/attachments (create), .../:attachmentId (file
 *                      download, metadata PATCH, DELETE → 204),
 *                      .../:attachmentId/:previewType (PDF preview)
 *   - flags            cases/:id/flags (list, flag)
 *   - transitions      cases/:id/transitions (the case's referrals/transfers)
 *   - instance         /api/v2/primero, /api/v2/agencies, /api/v2/users
 *   - health           /health, /health/:id (unauthenticated, 204 / 503)
 *
 * Errors use Primero's `{ errors: [{ status, resource, message }] }` envelope.
 */

type Params = Record<string, any>;

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const path = (req: FastifyRequest) => req.url.split('?')[0];

export function primeroError(reply: FastifyReply, req: FastifyRequest, status: number, message: string, detail?: unknown) {
  reply.code(status);
  return { errors: [{ status, resource: path(req), message, ...(detail === undefined ? {} : { detail }) }] };
}

const userName = (req: FastifyRequest) => (req.mockAuth as any)?.username ?? 'primero';

/** A one-page PDF, small enough to keep inline (the "preview" of a converted document). */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
);

/** The `Attachment#to_h_api` serialization (plus `data.record` on writes). */
function attachmentApi(a: Params, caseId: string) {
  const { base64: _b, record_id: _r, ...rest } = a;
  return {
    ...rest,
    attachment_url: `/rails/active_storage/blobs/${a.id}/${encodeURIComponent(a.file_name ?? 'file')}`,
    ...(a.content_type === 'application/msword' || /wordprocessingml/.test(a.content_type ?? '')
      ? { preview_url: `/api/v2/cases/${caseId}/attachments/${a.id}/pdf` }
      : {}),
  };
}

export function registerRecordApi(app: FastifyInstance, store: DataStore) {
  const findCase = (req: FastifyRequest, reply: FastifyReply) => {
    const id = String((req.params as Params).id);
    const found = store.get('cases', id);
    if (found === undefined) return { error: primeroError(reply, req, 404, 'Not Found') };
    return { record: found as Params };
  };

  // ------------------------------------------------------------ case incidents

  // ChildrenIncidents#index: the incidents linked to the case.
  app.get('/api/v2/cases/:id/incidents', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const data = store.list('incidents', (i) =>
      [record.id, record.case_id].includes(i.incident_case_id ?? i.case_id)
    );
    return { data, metadata: { total: data.length, per: data.length || 20, page: 1 } };
  });

  // ChildrenIncidents#update_bulk: link existing incidents, no body.
  app.post('/api/v2/cases/:id/incidents', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const ids = (req.body as Params)?.data?.incident_ids;
    if (!Array.isArray(ids)) return primeroError(reply, req, 422, 'data.incident_ids is required');
    const missing = ids.filter((id) => store.get('incidents', String(id)) === undefined);
    if (missing.length) return primeroError(reply, req, 404, 'Not Found', missing);
    for (const id of ids) {
      const inc = store.get('incidents', String(id)) as Params;
      store.replace('incidents', String(id), { ...inc, incident_case_id: record.id, case_id: record.case_id });
    }
    reply.code(204);
    return null;
  });

  // ChildrenIncidents#new: an unsaved incident pre-filled from the case.
  app.get('/api/v2/cases/:id/incidents/new', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const d = record.data ?? {};
    return {
      data: {
        status: 'open',
        record_state: true,
        module_id: 'primeromodule-cp',
        owned_by: userName(req),
        incident_case_id: record.id,
        case_id_display: record.case_id,
        age: d.age,
        sex: d.sex,
        name_first: d.name_first,
        name_last: d.name_last,
      },
    };
  });

  // --------------------------------------------------------------- attachments

  const findAttachment = (req: FastifyRequest, reply: FastifyReply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return { error };
    const att = store.get('attachments', String((req.params as Params).attachmentId)) as Params | undefined;
    if (!att || att.record_id !== record.id) return { error: primeroError(reply, req, 404, 'Not Found') };
    return { record, att };
  };

  app.post('/api/v2/cases/:id/attachments', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const d = (req.body as Params)?.data ?? {};
    const missing = ['field_name', 'attachment_type', 'attachment'].filter((k) => !d[k]);
    if (missing.length) return primeroError(reply, req, 422, 'Invalid Attachment JSON', missing);
    const att = {
      id: store.count('attachments') + 100,
      record_id: record.id,
      field_name: d.field_name,
      attachment_type: d.attachment_type,
      file_name: d.file_name ?? `${d.field_name}-${Date.now()}`,
      content_type: d.content_type ?? 'application/octet-stream',
      date: d.date ?? null,
      description: d.description ?? null,
      is_current: d.is_current ?? false,
      comments: d.comments ?? null,
      base64: String(d.attachment),
    };
    store.create('attachments', String(att.id), att);
    return { data: { ...attachmentApi(att, record.id), record: { id: record.id, last_updated_at: now() } } };
  });

  const sendFile = (reply: FastifyReply, att: Params, pdf: boolean) => {
    if (pdf) {
      reply.type('application/pdf');
      reply.header('Content-Disposition', `inline; filename="${String(att.file_name).replace(/\.\w+$/, '')}.pdf"`);
      return reply.send(PDF);
    }
    reply.type(att.content_type ?? 'application/octet-stream');
    reply.header('Content-Disposition', `inline; filename="${att.file_name}"`);
    return reply.send(Buffer.from(att.base64 ?? '', 'base64'));
  };

  app.get('/api/v2/cases/:id/attachments/:attachmentId', async (req, reply) => {
    const { att, error } = findAttachment(req, reply);
    if (!att) return error;
    return sendFile(reply, att, false);
  });

  // `(:preview_type)`: `pdf` sends the converted preview, anything else the original.
  app.get('/api/v2/cases/:id/attachments/:attachmentId/:previewType', async (req, reply) => {
    const { att, error } = findAttachment(req, reply);
    if (!att) return error;
    return sendFile(reply, att, (req.params as Params).previewType === 'pdf');
  });

  // Attachments#update: metadata only; file fields are refused with 422.
  app.patch('/api/v2/cases/:id/attachments/:attachmentId', async (req, reply) => {
    const { record, att, error } = findAttachment(req, reply);
    if (!att) return error;
    const d = (req.body as Params)?.data ?? {};
    const invalid = ['attachment_type', 'field_name', 'file_name', 'attachment'].filter((k) => k in d);
    if (invalid.length) return primeroError(reply, req, 422, 'Invalid Attachment JSON', invalid);
    const allowed = ['description', 'is_current', 'date', 'comments', 'signature_provided_by'];
    const updated = { ...att, ...Object.fromEntries(Object.entries(d).filter(([k]) => allowed.includes(k))) };
    store.replace('attachments', String(att.id), updated);
    return { data: { ...attachmentApi(updated, record!.id), record: { id: record!.id, last_updated_at: now() } } };
  });

  app.delete('/api/v2/cases/:id/attachments/:attachmentId', async (req, reply) => {
    const { att, error } = findAttachment(req, reply);
    if (!att) return error;
    store.destroy('attachments', String(att.id));
    reply.code(204);
    return null;
  });

  // --------------------------------------------------------------------- flags

  app.get('/api/v2/cases/:id/flags', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const data = store.list('flags', (f) => f.record_id === record.id);
    return { data, metadata: { total: data.length, per: 20, page: 1 } };
  });

  app.post('/api/v2/cases/:id/flags', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const d = (req.body as Params)?.data ?? {};
    if (!d.message) return primeroError(reply, req, 422, 'data.message is required');
    const flag = {
      id: store.count('flags') + 1,
      record_id: record.id,
      record_type: 'cases',
      date: d.date ?? today(),
      message: d.message,
      flagged_by: userName(req),
      removed: false,
      created_at: now(),
      system_generated_followup: false,
    };
    store.create('flags', String(flag.id), flag);
    return { data: flag };
  });

  // --------------------------------------------------------------- transitions

  // Transitions#index: every referral/transfer/assign on the case.
  app.get('/api/v2/cases/:id/transitions', async (req, reply) => {
    const { record, error } = findCase(req, reply);
    if (!record) return error;
    const data = store
      .list('referrals', (r) => r.record_id === record.id)
      .map((r) => ({ ...r, type: 'Referral', ...(r.data ?? {}) }));
    return { data, metadata: { total: data.length, per: 20, page: 1 } };
  });

  // ------------------------------------------------------------------ instance

  app.get('/api/v2/primero', async () => ({
    data: {
      sandbox_ui: true,
      config_ui: 'full',
      webpush_enabled: false,
      agencies: store.list('agencies').map((a) => ({ unique_id: a.unique_id, name: a.name?.en ?? a.name, logo_enabled: false })),
    },
  }));

  const listOf = (collection: string) => async (req: FastifyRequest) => {
    const q = req.query as Params;
    const per = Math.max(1, Number(q.per) || 20);
    const page = Math.max(1, Number(q.page) || 1);
    const all = store.list(collection);
    return { data: all.slice((page - 1) * per, page * per), metadata: { total: all.length, per, page } };
  };
  app.get('/api/v2/agencies', listOf('agencies'));
  app.get('/api/v2/users', listOf('users'));

  // -------------------------------------------------------------------- health

  // HealthController: outside api/v2 and unauthenticated (see plugin auth.exemptPaths).
  app.get('/health', async (_req, reply) => {
    reply.code(204);
    return null;
  });
  app.get('/health/:id', async (req, reply) => {
    if (['database', 'solr', 'server', 'api'].includes(String((req.params as Params).id))) {
      reply.code(204);
      return null;
    }
    reply.header('Retry-After', '60');
    reply.code(503);
    return null;
  });
}

/** Seed data for the record API: pinned attachments, a flag, agencies and users. */
export function seedRecordApi(store: DataStore, caseId: string) {
  const attachments = [
    {
      id: 1,
      record_id: caseId,
      field_name: 'photos',
      attachment_type: 'image',
      file_name: 'jane-doe.png',
      content_type: 'image/png',
      date: '2024-01-15',
      description: 'Registration photo',
      is_current: true,
      comments: null,
      // 1x1 transparent PNG
      base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    },
    {
      id: 2,
      record_id: caseId,
      field_name: 'other_documents',
      attachment_type: 'document',
      file_name: 'social-worker-assessment.docx',
      content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      date: '2024-01-22',
      description: 'Initial assessment',
      is_current: true,
      comments: null,
      base64: Buffer.from('PK mock docx').toString('base64'),
    },
  ];
  for (const a of attachments) store.create('attachments', String(a.id), a);

  store.create('flags', '1', {
    id: 1,
    record_id: caseId,
    record_type: 'cases',
    date: '2024-01-16',
    message: 'Follow up on school enrolment',
    flagged_by: 'caseworker1',
    removed: false,
    created_at: '2024-01-16T09:00:00.000Z',
    system_generated_followup: false,
  });

  const agencies = [
    { id: 1, unique_id: 'agency-unicef', agency_code: 'UN', name: { en: 'UNICEF' }, services: ['safehouse_service'], logo_enabled: false, disabled: false },
    { id: 2, unique_id: 'agency-moh', agency_code: 'MOH', name: { en: 'Ministry of Health' }, services: ['health_medical_service'], logo_enabled: false, disabled: false },
  ];
  for (const a of agencies) store.create('agencies', String(a.id), a);

  const users = [
    { id: 1, user_name: 'primero', full_name: 'System Administrator', email: 'primero@example.org', agency_id: 1, role_unique_id: 'role-superuser', user_group_unique_ids: ['usergroup-primero-cp'], locale: 'en', disabled: false },
    { id: 2, user_name: 'caseworker1', full_name: 'Case Worker One', email: 'caseworker1@example.org', agency_id: 1, role_unique_id: 'role-cp-case-worker', user_group_unique_ids: ['usergroup-primero-cp'], locale: 'en', disabled: false },
    { id: 3, user_name: 'social_worker2', full_name: 'Social Worker Two', email: 'social_worker2@example.org', agency_id: 2, role_unique_id: 'role-cp-case-worker', user_group_unique_ids: ['usergroup-primero-cp'], locale: 'en', disabled: false },
  ];
  for (const u of users) store.create('users', String(u.id), u);
}
