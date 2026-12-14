import type { FastifyInstance } from 'fastify';
import type { MockSystemPlugin, SystemConfig } from '../types.js';
import type { DataStore } from '../../store.js';
import { registerFhirRoutes } from '../shared/fhir.js';
import { seed } from './seed.js';
import { usage } from './usage.js';
import { guide } from './guide.js';

/**
 * openIMIS (health-insurance Digital Public Good). The openimis adaptor logs in
 * against POST /api/api_fhir_r4/login/ (returns a bearer token) and then reads
 * FHIR R4 resources under /api/api_fhir_r4/{resource} via getFHIR. Insurees are
 * Patients, families are Groups, policies are Contracts, benefits are
 * Coverages/Claims, products are InsurancePlans.
 *
 * api_fhir_r4 is a Django REST framework router of per-resource viewsets
 * (api_fhir_r4/urls.py), not a generic FHIR server, so the mock leaves out the
 * parts of the shared FHIR surface openIMIS does not have (transaction Bundles
 * at the base, /metadata, POST _search), answers a delete with 204, a PUT to an
 * unknown id with 404, and serves the router root (GET /api/api_fhir_r4/): a map
 * of each registered route to its URL.
 */
const API_SEG = '/api/api_fhir_r4';

const RESOURCE_TYPES = [
  'Patient', 'Group', 'Contract', 'Coverage', 'Claim', 'Practitioner', 'Organization', 'Location', 'InsurancePlan',
];

const plugin: MockSystemPlugin = {
  name: 'openimis',
  credential: {
    type: 'userpass',
    fields: [
      { name: 'baseUrl', role: 'url' },
      { name: 'username', role: 'username', value: 'Admin' },
      { name: 'password', role: 'secret', secret: { charset: 'alnum', length: 16 } },
    ],
  },

  usage,
  guide,

  async overrides(app: FastifyInstance, store: DataStore, config: SystemConfig) {
    registerFhirRoutes(app, store, {
      apiSeg: API_SEG,
      resourceTypes: RESOURCE_TYPES,
      softwareName: 'openIMIS FHIR R4',
      port: config.port,
      loginPath: `${API_SEG}/login/`,
      loginResponse: () => ({ token: 'mock_openimis_token', exp: Date.now() + 3_600_000 }),
      omit: ['transaction', 'metadata', 'search-post'],
      deleteStatus: 204,
      updateAsCreate: false,
    });

    // GET /api/api_fhir_r4/ — the DRF router root: route name -> absolute URL
    // (with the trailing slash DRF writes). Reached with getFHIR('').
    app.get(`${API_SEG}/`, async (req) => {
      const path = req.url.split('?')[0].replace(/\/$/, '');
      const base = `${req.protocol}://${req.headers.host}${path}`;
      const names = ['login', ...RESOURCE_TYPES, ...store.list('CodeSystem').map((c) => `CodeSystem/${c.id}`)];
      return Object.fromEntries(names.map((n) => [n, `${base}/${n}/`]));
    });
  },

  seed,
};

export default plugin;
