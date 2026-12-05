import type { SystemGuide } from '../types.js';
import { EVENTS, LOCATIONS, VERSIONS } from './seed.js';

/**
 * Sandbox guide for the opencrvs system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'OpenCRVS',
  docs: 'https://docs.openfn.org/adaptors/packages/opencrvs-docs',
  blurb:
    'Civil registration & vital statistics. A v1 GraphQL search API (queryEvents → { data: { searchEvents } }) sits alongside the v2 events REST API: POST /api/events/events creates an event, …/notify advances it, POST /api/events/events/search lists them (there is no GET collection route), /api/events/locations lists places. Since v2.1 places are versioned: offices and facilities live under /api/events/locations, the country > district tree under /api/events/administrative-areas, and a PUT appends a dated version (quote the latest versionId as lastVersionId) rather than editing in place.',
  auth: 'Bearer JWT',
  examples: [
    {
      method: 'POST',
      path: '/graphql',
      label: 'searchEvents (queryEvents)',
      body: JSON.stringify({ query: 'query { searchEvents { totalItems results { id type } } }' }, null, 2),
    },
    {
      method: 'POST',
      path: '/api/events/events/search',
      label: 'Search registration events',
      body: JSON.stringify(
        {
          query: {
            type: 'and',
            clauses: [{ eventType: 'v2.birth', status: { type: 'anyOf', terms: ['REGISTERED'] } }],
          },
          limit: 10,
          offset: 0,
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/events/events',
      label: 'Create an event (createEvent)',
      body: JSON.stringify({ type: 'v2.birth', transactionId: 'sandbox-txn-1' }, null, 2),
    },
    { method: 'GET', path: '/api/events/locations', label: 'Location list' },
    {
      method: 'GET',
      path: `/api/events/events/${EVENTS.birth}`,
      label: 'Fetch one event document',
    },
    {
      method: 'POST',
      path: `/api/events/events/${EVENTS.death}/notify`,
      label: 'Notify an event (notifyEvent)',
      body: JSON.stringify(
        {
          transactionId: 'sandbox-txn-2',
          declaration: { 'deceased.dod': '2024-02-08' },
        },
        null,
        2
      ),
    },
    { method: 'GET', path: '/api/events/administrative-areas', label: 'Administrative area list' },
    {
      method: 'POST',
      path: '/api/events/administrative-areas',
      label: 'Add a district',
      body: JSON.stringify({ name: 'Pujehun', externalId: 'PU', parentId: LOCATIONS.country }, null, 2),
    },
    {
      method: 'PUT',
      path: `/api/events/administrative-areas/${LOCATIONS.kenema}`,
      label: 'Recode a district from a future date',
      body: JSON.stringify(
        { name: 'Kenema', externalId: 'SL-KE', status: 'active', effectiveFrom: '2027-01-01', lastVersionId: VERSIONS.kenema },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: `/api/events/administrative-areas/${LOCATIONS.district}/versions/${VERSIONS.districtPending}`,
      label: "Withdraw a district's scheduled rename",
    },
    {
      method: 'POST',
      path: '/api/events/locations',
      label: 'Register a health facility',
      body: JSON.stringify(
        { name: 'Bo Government Hospital', externalId: 'BoGovHosp01', administrativeAreaId: LOCATIONS.district, locationType: 'HEALTH_FACILITY' },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: `/api/events/locations/${LOCATIONS.facility}`,
      label: 'Rename a facility from a future date',
      body: JSON.stringify(
        { name: 'Ngelehun Community Health Centre', externalId: 'HPGiE9Jjh2r', status: 'active', effectiveFrom: '2027-01-01', lastVersionId: VERSIONS.facility },
        null,
        2
      ),
    },
    {
      method: 'DELETE',
      path: `/api/events/locations/${LOCATIONS.office}/versions/${VERSIONS.officePending}`,
      label: "Withdraw an office's scheduled rename",
    },
  ],
};
