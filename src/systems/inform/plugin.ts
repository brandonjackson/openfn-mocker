import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * UNICEF InForm — a KoboToolbox/KPI-based form deployment. Token auth
 * ("Authorization: Token <access_token>"). The adaptor builds every request as
 * `<baseUrl>/api/<apiVersion>/<path>` (apiVersion pinned to `v1`, the adaptor's default), so routes
 * live under `/api/v1/...` (forms, forms/:id, data/:id, data/:id/:subId,
 * media/:id); list endpoints answer a plain JSON array, as Ona's onadata does.
 *
 * Beyond the named functions, the adaptor's generic `http.get` / `http.request`
 * reach the rest of the API under the same prefix. The parts a submission
 * workflow most often needs are served: the attachment list (media?instance=),
 * a submission's labels (data/:pk/:dataid/labels: list, add, remove), a form's
 * bounding box (forms/:pk/bbox) and submission counts grouped by a field
 * (stats/submissions/:pk?group=).
 */

/** Ona's TagField: a comma-separated string (or a list) of tag names. */
function parseTags(value: unknown): string[] {
  const parts = Array.isArray(value) ? value.map(String) : typeof value === 'string' ? value.split(',') : [];
  return [...new Set(parts.map((t) => t.trim()).filter(Boolean))];
}

const plugin: MockSystemPlugin = {
  name: 'inform',
  // InForm authenticates with `Authorization: Token <access_token>`.
  // `/storage` is exempt: downloadAttachment resolves a file to a storage URL
  // (via GET files/:id) and then fetches those bytes with a *bare* request (no
  // auth), exactly as a real pre-signed storage link would be reachable.
  auth: { required: true, schemes: ['token'], exemptPaths: ['/storage'] },
  credential: {
    type: 'apikey',
    authHeader: { scheme: 'token', value: 'mock-token' },
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'access_token', role: 'secret', secret: { charset: 'hex', length: 40 } },
      { name: 'apiVersion', role: 'static', value: 'v1' },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, _config: SystemConfig) {
    // --- Forms -------------------------------------------------------------
    // getForms — list deployed forms.
    // Ona answers list endpoints with a plain JSON array.
    app.get('/api/v1/forms', async () => store.list('forms'));

    // GET media — attachment list, filtered by ?instance= (a submission) and/or
    // ?xform= (a form). Each entry is the same record media/:id returns.
    app.get('/api/v1/media', async (req) => {
      const q = (req.query ?? {}) as Record<string, any>;
      let items = store.list('media');
      if (q.instance !== undefined) items = items.filter((m) => String(m.instance) === String(q.instance));
      if (q.xform !== undefined) items = items.filter((m) => String(m.xform) === String(q.xform));
      return items;
    });

    // getAttachmentMetadata — media metadata by id.
    // (registered before /forms/:id so the routes stay unambiguous)
    app.get('/api/v1/media/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('media', id);
      if (!found) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // downloadAttachment — GET files/:id resolves the attachment to a storage
    // URL returned in the `location` header; the adaptor then fetches those bytes
    // separately (unauthenticated) from the exempt /storage route below.
    app.get('/api/v1/files/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const file = store.get('files', id);
      if (!file) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      // Build a mount-prefix-aware absolute URL to the bytes (the adaptor does a
      // bare global fetch on it, so it must be absolute and reachable directly).
      const path = req.url.split('?')[0];
      const prefix = path.slice(0, path.indexOf('/api/v1/files/'));
      const origin = `${req.protocol}://${req.headers.host}`;
      // Ona redirects (302) to the stored file; the adaptor doesn't follow it
      // but reads the Location header and fetches the bytes itself.
      reply.header('location', `${origin}${prefix}/storage/${id}`);
      reply.code(302);
      return reply.send();
    });

    // /storage/:id — the attachment bytes (stands in for a pre-signed storage
    // URL). Auth-exempt (see plugin.auth.exemptPaths), because downloadAttachment
    // fetches it without credentials.
    app.get('/storage/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const file = store.get('files', id);
      if (!file) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      reply.type(file.mimetype ?? 'application/octet-stream');
      return reply.send(Buffer.from(file.base64, 'base64'));
    });

    // getForm — form structure (JSON schema of fields).
    app.get('/api/v1/forms/:id/form.json', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const form = store.get('forms', id);
      if (!form) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return {
        name: form.name ?? 'Form',
        children: [
          { name: 'name', type: 'text', label: 'Name' },
          { name: 'age', type: 'integer', label: 'Age' },
        ],
      };
    });

    // GET forms/:id/bbox — bounding box of the form's geolocated submissions:
    // { bbox: [min_lng, min_lat, max_lng, max_lat] }, or { bbox: null } when
    // none has a location (XFormViewSet.bbox). _geolocation is [lat, lng].
    app.get('/api/v1/forms/:id/bbox', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      if (!store.get('forms', id)) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      const points = store
        .list('submissions', (s) => String(s._xform_id) === id)
        .map((s) => s._geolocation)
        .filter((g): g is [number, number] => Array.isArray(g) && typeof g[0] === 'number' && typeof g[1] === 'number');
      if (!points.length) return { bbox: null };
      const lats = points.map((p) => p[0]);
      const lngs = points.map((p) => p[1]);
      return { bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)] };
    });

    // GET stats/submissions/:id?group=<field>&name=<alias> — submission counts
    // grouped by a field: [{ count, <alias or field>: value }]. A date field
    // (here _submission_time) is grouped by day. `group` is required.
    app.get('/api/v1/stats/submissions/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const q = (req.query ?? {}) as Record<string, any>;
      if (!store.get('forms', id)) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      if (typeof q.group !== 'string' || !q.group) {
        reply.code(400);
        return { detail: 'Expecting `group` and `name` query parameters.' };
      }
      const name = typeof q.name === 'string' && q.name ? q.name : q.group;
      const counts = new Map<string, { value: any; count: number }>();
      for (const s of store.list('submissions', (sub) => String(sub._xform_id) === id)) {
        let value = s[q.group] ?? null;
        if (q.group === '_submission_time' && typeof value === 'string') value = value.slice(0, 10);
        const key = JSON.stringify(value);
        const hit = counts.get(key) ?? { value, count: 0 };
        hit.count += 1;
        counts.set(key, hit);
      }
      return [...counts.values()].map((c) => ({ count: c.count, [name]: c.value }));
    });

    // getForm — single form by id.
    app.get('/api/v1/forms/:id', async (req, reply) => {
      const id = String((req.params as Record<string, any>).id);
      const found = store.get('forms', id);
      if (!found) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // --- Data (submissions) ------------------------------------------------
    // Labels (tags) of a submission (LabelsMixin): GET lists them, POST
    // { tags: 'a, b' } adds (201, the full list), DELETE .../labels/:label
    // removes one (200 with the remaining list; 202 when it was not there).
    const submissionOf = (req: any): any | undefined => {
      const { id, subId } = req.params as Record<string, any>;
      const found = store.get('submissions', String(subId));
      return found && String(found._xform_id) === String(id) ? found : undefined;
    };
    app.get('/api/v1/data/:id/:subId/labels', async (req, reply) => {
      const sub = submissionOf(req);
      if (!sub) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return Array.isArray(sub._tags) ? sub._tags : [];
    });
    app.post('/api/v1/data/:id/:subId/labels', async (req, reply) => {
      const sub = submissionOf(req);
      if (!sub) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      const current: string[] = Array.isArray(sub._tags) ? sub._tags : [];
      const added = parseTags((req.body as Record<string, any> | undefined)?.tags);
      // An empty or missing `tags` adds nothing and answers 200 with the list as it is.
      if (!added.length) return current;
      const tags = [...new Set([...current, ...added])];
      store.replace('submissions', String(sub._id), { ...sub, _tags: tags });
      reply.code(201);
      return tags;
    });
    app.delete('/api/v1/data/:id/:subId/labels/:label', async (req, reply) => {
      const sub = submissionOf(req);
      if (!sub) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      const label = String((req.params as Record<string, any>).label);
      const current: string[] = Array.isArray(sub._tags) ? sub._tags : [];
      const tags = current.filter((t) => t !== label);
      if (tags.length === current.length) {
        reply.code(202);
        return current;
      }
      store.replace('submissions', String(sub._id), { ...sub, _tags: tags });
      return tags;
    });

    // getSubmission — single submission by id (static-count route wins).
    app.get('/api/v1/data/:id/:subId', async (req, reply) => {
      const { subId } = req.params as Record<string, any>;
      const found = store.get('submissions', String(subId));
      if (!found) {
        reply.code(404);
        return { detail: 'Not found.' };
      }
      return found;
    });

    // getSubmissions — submissions for a form.
    app.get('/api/v1/data/:id', async () => store.list('submissions'));
  },

  seed,
};

export default plugin;
