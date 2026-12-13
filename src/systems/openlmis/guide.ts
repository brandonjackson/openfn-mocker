import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openlmis system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'OpenLMIS',
  docs: 'https://docs.openfn.org/adaptors/packages/openlmis-docs',
  blurb:
    'Logistics management (v3). OAuth2 token via POST /api/oauth/token; reference-data + requisition lists use the Spring Data { content, totalElements, totalPages, … } page envelope. Facilities, orderables, programs, manufacturers and requisitions are served.',
  auth: 'OAuth2 (POST /api/oauth/token)',
  examples: [
    { method: 'POST', path: '/api/oauth/token?grant_type=client_credentials', label: 'Get an access token' },
    { method: 'GET', path: '/api/facilities', label: 'Facilities (Spring page envelope)' },
    { method: 'GET', path: '/api/orderables', label: 'Products / orderables' },
    { method: 'GET', path: '/api/requisitions', label: 'Requisitions' },
    {
      method: 'POST',
      path: '/api/requisitions/initiate?program=10845cb9-d365-4aaa-badd-b4fa39c6a26a&facility=a6799d64-d10d-4011-b8c2-0e4d4a3f0001&emergency=false',
      label: 'Initiate a requisition',
    },
    { method: 'GET', path: '/api/facilities/e6799d64-d10d-4011-b8c2-0e4d4a3f0000', label: 'One facility (Bo District Warehouse)' },
    { method: 'GET', path: '/api/orderables/cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', label: 'One orderable, with its program settings' },
    { method: 'GET', path: '/api/programs', label: 'Programs' },
    { method: 'GET', path: '/api/programs/10845cb9-d365-4aaa-badd-b4fa39c6a26a', label: 'One program (EPI)' },
    {
      method: 'PUT',
      path: '/api/programs/418bdc1d-c303-4bd0-b2d3-d8901150a983',
      label: 'Update a program',
      body: JSON.stringify({ name: 'Essential Meds', code: 'PRG001' }, null, 2),
      id: 'put-program',
    },
    { method: 'GET', path: '/api/requisitions/b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0300', label: 'One requisition, with its line items' },
    { method: 'GET', path: '/api/manufacturers', label: 'Manufacturers' },
    { method: 'GET', path: '/api/manufacturers/7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0400', label: 'One manufacturer' },
    {
      method: 'POST',
      path: '/api/manufacturers',
      label: 'Register a manufacturer',
      body: JSON.stringify({ code: 'ABBOTT', name: 'Abbott Diagnostics', countryCode: 'US' }, null, 2),
    },
    {
      method: 'PUT',
      path: '/api/manufacturers/7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0401',
      label: 'Update a manufacturer',
      body: JSON.stringify({ code: 'SDB', name: 'SD Biosensor Inc.', countryCode: 'KR', active: true }, null, 2),
    },
  ],
};
