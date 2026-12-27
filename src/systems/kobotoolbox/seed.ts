import { createHash, randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { exampleCsv, examplePng } from '../shared/attachments.js';

export const DEFAULT_PORT = 4016;

const UID_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** KoboToolbox asset uids look like `a` + 13 alphanumerics (e.g. aKEj3xKFrZ5pDn). */
export function makeAssetUid(): string {
  let out = 'a';
  for (let i = 0; i < 13; i++) out += UID_CHARS[Math.floor(Math.random() * UID_CHARS.length)];
  return out;
}

/** Build the canonical self URL for an asset on this mock server. */
export function assetUrl(port: number, uid: string): string {
  return `http://localhost:${port}/api/v2/assets/${uid}/`;
}

/** A deterministic Kobo attachment uid (`att` + 22 chars) derived from a seed. */
export function attachmentUid(seed: string): string {
  return `att${versionId(seed).slice(1)}`;
}

/** A deterministic Kobo-style version id (`v` + 22 chars) derived from a seed. */
export function versionId(seed: string): string {
  let h = 0;
  let out = 'v';
  for (let i = 0; out.length < 23; i++) {
    h = (h * 31 + seed.charCodeAt(i % seed.length) + i) >>> 0;
    out += UID_CHARS[h % UID_CHARS.length];
  }
  return out;
}

/** A fresh KPI uid: a type prefix and 22 random characters (`h…` hook, `es…` export setting). */
export function koboUid(prefix: string): string {
  let out = prefix;
  for (let i = 0; i < 22; i++) out += UID_CHARS[Math.floor(Math.random() * UID_CHARS.length)];
  return out;
}

/** The same uid for the same key every time, so an example can name a seeded record. */
export function stableUid(prefix: string, key: string): string {
  const digest = createHash('sha256').update(key).digest();
  return prefix + Array.from(digest.subarray(0, 22), (b) => UID_CHARS[b % UID_CHARS.length]).join('');
}

/**
 * What KPI adds to form content when it saves it: a `$kuid` per row, and the
 * derived names of questions and choices.
 */
export function normalizeContent(content: Record<string, any>): Record<string, any> {
  const rows = (list: unknown, name: (row: Record<string, any>) => Record<string, any>) =>
    (list as Array<Record<string, any>>).map((row, i) => ({
      ...name(row), $kuid: stableUid('', `${row.list_name ?? 'q'}-${row.name ?? i}`).slice(0, 9), ...row,
      ...(typeof row.label === 'string' ? { label: [row.label] } : {}),
    }));
  return {
    ...content,
    ...(Array.isArray(content.survey) ? { survey: rows(content.survey, (r) => (r.name ? { $autoname: r.name, $xpath: r.name } : {})) } : {}),
    ...(Array.isArray(content.choices) ? { choices: rows(content.choices, (r) => ({ $autovalue: String(r.name) })) } : {}),
  };
}

/** Labels KPI's Asset.get_label_for_permission() gives each permission on a survey. */
export const LABELS: Record<string, string> = {
  view_asset: 'View form',
  change_asset: 'Edit form',
  manage_asset: 'Manage project',
  add_submissions: 'Add submissions',
  view_submissions: 'View submissions',
  partial_submissions: 'Act on submissions only from specific users',
  change_submissions: 'Edit submissions',
  delete_submissions: 'Delete submissions',
  validate_submissions: 'Validate submissions',
};

const SUBMISSION_PERMS = ['view_submissions', 'change_submissions', 'delete_submissions', 'validate_submissions'];

/** Asset.IMPLIED_PERMISSIONS (transitively closed) and CONTRADICTORY_PERMISSIONS. */
export const PERMISSIONS: Array<{ codename: string; name: string; implied: string[]; contradictory: string[] }> = [
  { codename: 'add_submissions', name: 'Can submit data to asset', implied: [], contradictory: [] },
  { codename: 'change_asset', name: 'Can change asset', implied: ['view_asset'], contradictory: [] },
  { codename: 'change_submissions', name: 'Can modify submitted data for asset', implied: ['add_submissions', 'view_asset', 'view_submissions'], contradictory: ['partial_submissions'] },
  { codename: 'delete_submissions', name: 'Can delete submitted data for asset', implied: ['view_asset', 'view_submissions'], contradictory: ['partial_submissions'] },
  { codename: 'discover_asset', name: 'Can discover asset in public lists', implied: ['view_asset'], contradictory: [] },
  { codename: 'manage_asset', name: 'Can manage all aspects of asset', implied: ['add_submissions', 'change_asset', 'change_submissions', 'delete_submissions', 'discover_asset', 'validate_submissions', 'view_asset', 'view_submissions'], contradictory: ['partial_submissions'] },
  { codename: 'partial_submissions', name: 'Can make partial actions on submitted data for asset for specific users', implied: ['view_asset'], contradictory: [...SUBMISSION_PERMS, 'manage_asset'] },
  { codename: 'validate_submissions', name: 'Can validate submitted data asset', implied: ['view_asset', 'view_submissions'], contradictory: ['partial_submissions'] },
  { codename: 'view_asset', name: 'Can view asset', implied: [], contradictory: [] },
  { codename: 'view_submissions', name: 'Can view submitted data for asset', implied: ['view_asset'], contradictory: ['partial_submissions'] },
];

/** Asset.assign_perm(): also grants what the permission implies and drops what contradicts it. */
export function assignPermission(store: DataStore, asset: string, username: string, codename: string, partial?: unknown): Record<string, any> {
  const held = () => store.list('permission_assignments', (a) => a.asset === asset && a.username === username);
  const { implied, contradictory } = PERMISSIONS.find((p) => p.codename === codename)!;
  for (const a of held()) if (contradictory.includes(a.codename)) store.destroy('permission_assignments', a.uid);
  for (const c of [codename, ...implied]) {
    if (c === 'discover_asset' || held().some((a) => a.codename === c)) continue;
    const uid = stableUid('p', `${asset}/${username}/${c}`);
    store.create('permission_assignments', uid, { uid, asset, username, codename: c });
  }
  const row = held().find((a) => a.codename === codename)!;
  return partial ? store.update('permission_assignments', row.uid, { partial_permissions: partial })! : row;
}

/** Asset.remove_perm(): taking a permission away also takes every one that implies it. */
export function removePermission(store: DataStore, asset: string, username: string, codename: string): void {
  for (const a of store.list('permission_assignments', (x) => x.asset === asset && x.username === username)) {
    if (a.codename === codename || PERMISSIONS.find((p) => p.codename === a.codename)!.implied.includes(codename)) {
      store.destroy('permission_assignments', a.uid);
    }
  }
}

/** Append a project history entry (GET /assets/{uid}/history/). */
export function logHistory(
  store: DataStore, asset: string, username: string, action: string, extra: Record<string, any>, at = new Date().toISOString()
): void {
  const id = String(store.count('history') + 1).padStart(6, '0');
  const subtype = /permission|sharing/.test(action) ? 'permission' : 'project';
  store.create('history', id, {
    id, asset, username, action, date_created: at,
    metadata: { source: 'OpenFn', asset_uid: asset, ip_address: '127.0.0.1', log_subtype: subtype, project_owner: store.get('assets', asset)?.owner__username ?? username, ...extra },
  });
}

/** Record a form version. KPI writes one whenever the content changes, deployed or not. */
export function addVersion(store: DataStore, asset: string, content: unknown, opts: { uid?: string; deployed?: boolean; at?: string } = {}): string {
  const uid = opts.uid ?? koboUid('v');
  store.create('versions', uid, {
    uid, asset, content, deployed: opts.deployed ?? false, date_modified: opts.at ?? new Date().toISOString(),
    content_hash: createHash('sha1').update(JSON.stringify(content ?? {})).digest('hex'),
  });
  return uid;
}

/** An XLSForm survey row, as KPI stores it in an asset's content. */
function question(type: string, name: string, label: string, extra: Record<string, any> = {}): Record<string, any> {
  return { type, name, label: [label], required: false, ...extra };
}

/** Parse a KoboToolbox `gps` string ("lat lon [alt acc]") into `[lat, lon]`. */
function parseGeo(gps: unknown): [number | null, number | null] {
  if (typeof gps !== 'string') return [null, null];
  const [lat, lon] = gps.trim().split(/\s+/).map(Number);
  return [Number.isFinite(lat) ? lat : null, Number.isFinite(lon) ? lon : null];
}

/**
 * Standard KoboToolbox submission metadata (the `_`- and slash-prefixed system
 * fields every real submission carries alongside its survey answers). Merged
 * into a submission by the seed and the create-submission route so a customer
 * sees the same shape from either path.
 */
export function koboSubmissionMeta(opts: {
  id: number;
  uuid: string;
  submissionTime: string;
  submittedBy: string;
  xformId: string;
  version: string;
  formhubUuid: string;
  fields?: Record<string, any>;
}): Record<string, any> {
  const instanceId = `uuid:${opts.uuid}`;
  const submitted = new Date(opts.submissionTime);
  const start = new Date(submitted.getTime() - 5 * 60_000).toISOString();
  return {
    _id: opts.id,
    'formhub/uuid': opts.formhubUuid,
    __version__: opts.version,
    'meta/instanceID': instanceId,
    'meta/rootUuid': instanceId,
    _xform_id_string: opts.xformId,
    _uuid: opts.uuid,
    _attachments: [],
    _status: 'submitted_via_web',
    _geolocation: parseGeo(opts.fields?.gps),
    _submission_time: opts.submissionTime,
    // KPI's base backend injects _date_modified (falling back to the submission
    // time for documents written before the field existed) and pops _tags and
    // _notes from every submission it serves (BaseDeploymentBackend
    // .get_submissions, kpi b06a5e5cde).
    _date_modified: opts.submissionTime,
    _validation_status: {},
    _submitted_by: opts.submittedBy,
    start,
    end: opts.submissionTime,
  };
}

/**
 * Expand a stored asset's core fields into the full KoboToolbox Asset serializer
 * a real `/api/v2/assets/` response returns: the derived self/data/xform links,
 * the owner + permission scaffolding, the `summary`, and the live `deployment__*`
 * rollups computed from `submissions`. Pure in (core, submissions, port) so both
 * the seed (bakes it into the store) and the plugin (rebuilds it on every read,
 * refreshing counts/port) share one definition. Only the stable core fields of
 * `core` are read; any already-derived fields are recomputed.
 */
export function buildAsset(
  core: Record<string, any>,
  submissions: Array<Record<string, any>>,
  port: number
): Record<string, any> {
  const uid = core.uid;
  const url = assetUrl(port, uid);
  const apiV2 = url.slice(0, url.indexOf('/assets/')); // http://host:port/api/v2
  const collection = `${apiV2}/assets/`;
  const kobocat = apiV2.slice(0, -'/api/v2'.length); // stands in for KOBOCAT_URL
  const username = core.owner__username ?? 'apiuser';
  const ownerUrl = `${apiV2}/users/${username}/`;

  const count = submissions.length;
  const lastSubmission =
    submissions
      .map((s) => s._submission_time)
      .filter(Boolean)
      .sort()
      .pop() ?? null;
  const columns = [...new Set(submissions.flatMap((s) => Object.keys(s)))]
    .filter((k) => !k.startsWith('_') && !k.includes('/') && k !== 'meta')
    .sort();

  const active = core.deployment__active ?? false;
  const hasDeployment = core.has_deployment ?? false;
  const deploymentStatus = hasDeployment ? (active ? 'deployed' : 'archived') : 'draft';
  const version = core.version_id ?? versionId(uid);
  const deploymentUuid = core.deployment__uuid ?? versionId(`fh-${uid}`).slice(1);

  return {
    url,
    owner: ownerUrl,
    owner__username: username,
    owner_label: username,
    parent: null,
    uid,
    kind: 'asset',
    name: core.name ?? 'Untitled asset',
    asset_type: core.asset_type ?? 'survey',
    version_id: version,
    deployed_version_id: hasDeployment ? core.deployed_version_id ?? version : null,
    version__content_hash: versionId(`h-${uid}`).slice(1),
    version_count: core.version_count ?? 1,
    date_created: core.date_created,
    date_modified: core.date_modified,
    date_deployed: hasDeployment ? core.date_modified ?? null : null,
    summary: {
      geo: columns.includes('gps'),
      labels: core.name ? [core.name] : [],
      columns,
      lock_all: false,
      lock_any: false,
      languages: [null],
      row_count: columns.length,
      default_translation: null,
    },
    settings: core.settings ?? {
      sector: { label: 'Public Health', value: 'Public Health' },
      country: [{ label: 'Sierra Leone', value: 'SLE' }],
      description: '',
      organization: '',
    },
    data_sharing: {},
    xform_link: `${collection}${uid}.xml`,
    xls_link: `${collection}${uid}.xls`,
    hooks_link: `${url}hooks/`,
    data: `${url}data/`,
    exports: `${url}exports/`,
    export_settings: [],
    paired_data: `${url}paired-data/`,
    files: [],
    downloads: [
      { format: 'xls', url: `${collection}${uid}.xls` },
      { format: 'xml', url: `${collection}${uid}.xml` },
    ],
    embeds: [
      { format: 'xls', url: `${url}xls/` },
      { format: 'xform', url: `${url}xform/` },
    ],
    assignable_permissions: [
      { url: `${apiV2}/permissions/view_asset/`, label: 'View form' },
      { url: `${apiV2}/permissions/change_asset/`, label: 'Edit form' },
      { url: `${apiV2}/permissions/view_submissions/`, label: 'View submissions' },
      { url: `${apiV2}/permissions/add_submissions/`, label: 'Add submissions' },
    ],
    permissions: [
      {
        url: `${url}permission-assignments/1/`,
        user: ownerUrl,
        permission: `${apiV2}/permissions/manage_asset/`,
        label: 'Manage project',
      },
    ],
    effective_permissions: [{ codename: 'manage_asset' }, { codename: 'view_asset' }, { codename: 'change_asset' }],
    tag_string: core.tag_string ?? '',
    access_types: null,
    children: { count: 0 },
    subscribers_count: 0,
    status: 'shared',
    analysis_form_json: { engines: {}, additional_fields: [] },
    report_styles: { default: {}, specified: {}, kuid_names: {} },
    report_custom: {},
    map_styles: {},
    map_custom: {},
    advanced_features: {},
    advanced_submission_schema: {},
    created_by: username,
    last_modified_by: username,
    project_ownership: null,
    content: core.content ?? {},
    has_deployment: hasDeployment,
    deployed_versions: { count: hasDeployment ? 1 : 0, next: null, previous: null, results: [] },
    deployment__identifier: hasDeployment ? url : null,
    deployment__active: active,
    deployment_status: deploymentStatus,
    deployment__links: {},
    // KPI's openrosa backend builds these on the KoboCAT host from the owner and
    // the xform id_string (the asset uid); a draft has none ({}). The mock has
    // no separate KoboCAT host, so they hang off this server's origin.
    deployment__data_download_links: hasDeployment
      ? {
          xls_legacy: `${kobocat}/${username}/exports/${uid}/xls/`,
          csv_legacy: `${kobocat}/${username}/exports/${uid}/csv/`,
          zip_legacy: `${kobocat}/${username}/exports/${uid}/zip/`,
          xls: `${kobocat}/${username}/reports/${uid}/export.xlsx`,
          csv: `${kobocat}/${username}/reports/${uid}/export.csv`,
        }
      : {},
    deployment__submission_count: count,
    deployment__last_submission_time: lastSubmission,
    deployment__uuid: deploymentUuid,
    deployment__encrypted: false,
  };
}

interface SeedAsset {
  uid: string;
  name: string;
  owner: string;
  /** Defaults to true; a draft asset has never been deployed. */
  deployed?: boolean;
  tags?: string;
  survey: Array<Record<string, any>>;
  choices?: Array<Record<string, any>>;
  submissions: Array<Record<string, any>>;
}

/**
 * Seed 4 assets (survey forms: 3 deployed, 1 draft) with ~10 submissions
 * distributed across the deployed ones.
 * Submissions carry a `_xform_id_string` pointing back at their asset uid; the
 * plugin derives `deployment__submission_count` from the live submission count.
 */
export function seed(store: DataStore, config: SystemConfig): void {
  const port = (config.port as number) || DEFAULT_PORT;

  // Fixed uids so tests / workflows are deterministic across reseeds.
  const assets: SeedAsset[] = [
    {
      uid: 'aHousehold01Q1',
      name: 'Household Survey Q1',
      owner: 'fieldteam',
      tags: 'baseline,households',
      survey: [
        question('text', 'household_head_name', 'Name of household head', { required: true }),
        question('integer', 'household_size', 'How many people live here?'),
        question('select_one', 'water_source', 'Main water source', { select_from_list_name: 'water' }),
        question('text', 'district', 'District'),
        question('image', 'photo', 'Photo of the dwelling'),
      ],
      choices: ['borehole', 'piped', 'well', 'river'].map((name) => ({ list_name: 'water', name, label: [name[0].toUpperCase() + name.slice(1)] })),
      submissions: [
        { household_head_name: 'Jane Doe', household_size: 5, water_source: 'borehole', district: 'Bo' },
        { household_head_name: 'John Smith', household_size: 3, water_source: 'piped', district: 'Bo' },
        { household_head_name: 'Amina Kamara', household_size: 7, water_source: 'well', district: 'Kenema' },
        { household_head_name: 'Mohamed Sesay', household_size: 4, water_source: 'borehole', district: 'Kenema' },
        { household_head_name: 'Fatmata Bangura', household_size: 6, water_source: 'river', district: 'Bo' },
      ],
    },
    {
      uid: 'aClinicVisit02',
      name: 'Clinic Visit Log',
      owner: 'clinicteam',
      tags: 'health',
      survey: [
        question('text', 'patient_name', 'Patient name', { required: true }),
        question('integer', 'age', 'Age in years'),
        question('decimal', 'temperature', 'Temperature (°C)'),
        question('text', 'diagnosis', 'Diagnosis'),
      ],
      submissions: [
        { patient_name: 'Aisha Turay', age: 28, temperature: 37.2, diagnosis: 'malaria' },
        { patient_name: 'Samuel Koroma', age: 45, temperature: 36.8, diagnosis: 'hypertension' },
        { patient_name: 'Grace Williams', age: 12, temperature: 38.1, diagnosis: 'malaria' },
      ],
    },
    {
      uid: 'aWaterPoint03',
      name: 'Water Point Assessment',
      owner: 'fieldteam',
      survey: [
        question('text', 'point_name', 'Water point', { required: true }),
        question('select_one', 'functional', 'Is it working?', { select_from_list_name: 'yes_no' }),
        question('geopoint', 'gps', 'Location'),
      ],
      choices: [
        { list_name: 'yes_no', name: 'yes', label: ['Yes'] },
        { list_name: 'yes_no', name: 'no', label: ['No'] },
      ],
      submissions: [
        { point_name: 'Ngelehun Well 1', functional: 'yes', gps: '7.9465 -11.7382' },
        { point_name: 'Ngelehun Borehole 2', functional: 'no', gps: '7.9501 -11.7411' },
      ],
    },
    {
      // A draft: built but never deployed, so it has no deployment (GET
      // /deployment/ 404s) and no submissions. POST /deployment/ deploys it.
      uid: 'aMarketPrice04',
      name: 'Market Price Survey (draft)',
      owner: 'fieldteam',
      deployed: false,
      survey: [question('text', 'commodity', 'Commodity'), question('decimal', 'price', 'Price per kg')],
      submissions: [],
    },
  ];

  for (const username of ['fieldteam', 'clinicteam', 'mocker', 'supervisor']) {
    store.create('users', username, { username, date_joined: '2023-11-06T09:00:00Z' });
  }

  const baseTime = Date.UTC(2024, 0, 15, 8, 0, 0);
  let idCounter = 12000;

  for (const asset of assets) {
    const version = versionId(asset.uid);
    const formhubUuid = versionId(`fh-${asset.uid}`).slice(1);

    // Build the submission records first so the asset's summary/rollups derive
    // from real data.
    const submissions = asset.submissions.map((fields, i) => {
      const id = ++idCounter;
      const submissionTime = new Date(baseTime + (i + 1) * 900_000).toISOString();
      return {
        ...koboSubmissionMeta({
          id,
          uuid: randomUUID(),
          submissionTime,
          submittedBy: asset.owner,
          xformId: asset.uid,
          version,
          formhubUuid,
          fields,
        }),
        ...fields,
      };
    });

    // Give the first Household Survey submission a media attachment so a workflow
    // can download a real submission attachment via
    // http.get('assets/.../data/<id>/attachments/<attId>', { parseAs: 'base64' }).
    // The bytes reuse the shared dummy PNG (see src/systems/shared/attachments.ts).
    if (asset.uid === 'aHousehold01Q1' && submissions.length) {
      const target = submissions[0];
      const attachmentId = 300001;
      const downloadUrl = `${assetUrl(port, asset.uid)}data/${target._id}/attachments/${attachmentId}/`;
      target.photo = examplePng.filename;
      target._attachments = [
        {
          id: attachmentId,
          // Every attachment also carries its own `att…` uid and the bare file
          // name alongside the stored path — both required on the resource.
          uid: attachmentUid(`${asset.uid}-${attachmentId}`),
          download_url: downloadUrl,
          download_small_url: downloadUrl,
          download_medium_url: downloadUrl,
          download_large_url: downloadUrl,
          mimetype: examplePng.mimeType,
          filename: `${asset.owner}/attachments/${formhubUuid}/${target._uuid}/${examplePng.filename}`,
          media_file_basename: examplePng.filename,
          instance: target._id,
          xform: 1,
          question_xpath: 'photo',
          is_deleted: false,
        },
      ];
      store.create('attachments', String(attachmentId), {
        id: attachmentId,
        mimetype: examplePng.mimeType,
        base64: examplePng.base64,
        size: examplePng.size,
      });
    }

    // Two submissions of the household survey are already reviewed.
    if (asset.uid === 'aHousehold01Q1') {
      const review = (uid: string, label: string) => ({ timestamp: Math.floor(baseTime / 1000) + 86_400, uid, by_whom: 'supervisor', label });
      submissions[0]._validation_status = review('validation_status_approved', 'Approved');
      submissions[1]._validation_status = review('validation_status_on_hold', 'On Hold');
    }

    const deployed = asset.deployed !== false;
    const content = normalizeContent({
      schema: '1', survey: asset.survey, ...(asset.choices ? { choices: asset.choices } : {}), settings: {},
      translated: ['label'], translations: [null],
    });
    const created = new Date(baseTime).toISOString();
    addVersion(store, asset.uid, content, { uid: version, deployed, at: created });

    const core = {
      content,
      tag_string: asset.tags ?? '',
      uid: asset.uid,
      name: asset.name,
      asset_type: 'survey',
      deployment__active: deployed,
      has_deployment: deployed,
      version_id: version,
      deployment__uuid: formhubUuid,
      date_created: new Date(baseTime).toISOString(),
      date_modified: new Date(baseTime + 3_600_000).toISOString(),
      owner__username: asset.owner,
    };
    store.create('assets', asset.uid, buildAsset(core, submissions, port));
    for (const submission of submissions) store.create('submissions', String(submission._id), submission);

    assignPermission(store, asset.uid, asset.owner, 'manage_asset');
    if (deployed) logHistory(store, asset.uid, asset.owner, 'deploy', { latest_deployed_version_uid: version }, created);
  }

  seedProject(store, port, new Date(baseTime + 7_200_000).toISOString());
}

/** What a running project collects around its form: a REST Service, sharing, an export recipe, a media file. */
function seedProject(store: DataStore, port: number, at: string): void {
  const asset = 'aHousehold01Q1';
  assignPermission(store, asset, 'supervisor', 'validate_submissions');
  logHistory(store, asset, 'fieldteam', 'modify-user-permissions', { permissions: { username: 'supervisor', added: ['validate_submissions'], removed: [] } }, at);

  // The webhook that hands each submission to an OpenFn workflow.
  const hook = { uid: 'hOpenFnIntake', active: true, endpoint: 'https://app.openfn.org/i/00000000-0000-4000-8000-000000000000' };
  store.create('hooks', hook.uid, {
    ...hook, asset, name: 'Send to OpenFn', auth_level: 'no_auth', email_notification: true, export_type: 'json',
    payload_template: null, settings: { custom_headers: {} }, subset_fields: [], date_modified: at,
  });
  logHistory(store, asset, 'fieldteam', 'register-service', { hook }, at);
  [
    { uid: 'hlDelivered01', submission_id: 12001, status: 2, status_code: 200, message: 'OK', tries: 1 },
    { uid: 'hlFailed02', submission_id: 12002, status: 0, status_code: 503, message: 'Service Unavailable', tries: 3 },
    { uid: 'hlFailed03', submission_id: 12003, status: 0, status_code: 504, message: 'Gateway Timeout', tries: 3 },
  ].forEach((log) => store.create('hook_logs', log.uid, { ...log, hook: hook.uid, date_modified: at }));

  store.create('export_settings', 'esWeeklyCsv', {
    uid: 'esWeeklyCsv', asset, name: 'Weekly CSV', date_modified: at,
    export_settings: {
      type: 'csv', lang: '_xml', fields: [], group_sep: '/', multiple_select: 'both', hierarchy_in_labels: false,
      fields_from_all_versions: true,
    },
  });
  store.create('exports', 'eJanuaryCsv', {
    uid: 'eJanuaryCsv', asset, user: 'fieldteam', status: 'complete', date_created: at, last_submission_time: at,
    data: {
      type: 'csv', lang: '_xml', fields: [], group_sep: '/', multiple_select: 'both', hierarchy_in_labels: false,
      fields_from_all_versions: true, source: assetUrl(port, asset), processing_time_seconds: 0.4,
    },
  });
  store.create('asset_files', 'afFacilities', {
    uid: 'afFacilities', asset, username: 'fieldteam', file_type: 'form_media', description: 'default', date_created: at,
    base64: exampleCsv.base64,
    metadata: {
      filename: 'facilities.csv', mimetype: 'text/csv',
      hash: `md5:${createHash('md5').update(exampleCsv.bytes()).digest('hex')}`,
    },
  });
}
