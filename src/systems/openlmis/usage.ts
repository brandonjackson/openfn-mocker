import type { UsageExample } from '../types.js';

/**
 * Usage examples for the openlmis sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: "get", signature: "get(path, options, callback?)", description: "Send a GET request to retrieve a resource from OpenLMIS.",
    code: "get('/facilities');", apiRef: "ex1" },
  { fn: "get", signature: "get(path, options, callback?)", description: "Look a requisition up by its human-readable code (assigned when it is initiated).",
    code: "get('/requisitions/search?code=REQ-FAC002-PRG001-202403-0001');", apiRef: "requisition-by-code" },
  { fn: "get", signature: "get(path, options, callback?)", description: "List the orderables that are a given commodity type, e.g. every antimalarial product.",
    code: "get('/orderables?commodityTypeId=9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e01');", apiRef: "orderables-by-commodity-type" },
  { fn: "get", signature: "get(path, options, callback?)", description: "List a product's lots that expire on or after a date.",
    code: "get('/lots?orderableId=cd9e1412-8703-40e1-8b3c-0e4d4a3f0100&expirationDateFrom=2027-06-01');", apiRef: "lots-by-orderable" },
  { fn: "get", signature: "get(path, options, callback?)", description: "Find the commodity types filed under a parent category, ordered by name.",
    code: "get('/commodityTypes?parentId=9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e00');", apiRef: "commodity-types-by-parent" },
  { fn: "post", signature: "post(path, body, callback?)", description: "Send a POST request to create a resource, e.g. initiate a requisition.",
    code: "post(`/requisitions/initiate?program=${$.programId}&facility=${$.facilityId}&emergency=false`, {});", apiRef: "ex4" },
  { fn: "post", signature: "post(path, body, callback?)", description: "Prepare a draft vaccine forecast for a facility from its catchment population.",
    code: "post('/forecasts/prepare', {\n  facilityId: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',\n  programId: '10845cb9-d365-4aaa-badd-b4fa39c6a26a',\n  targetYear: 2027,\n  catchmentPopulation: 12500,\n});", apiRef: "prepare-forecast" },
  { fn: "get", signature: "get(path, params, callback?)", description: "List the vaccine forecasts of a program and year, by status.",
    code: "get('/forecasts', {\n  programId: '10845cb9-d365-4aaa-badd-b4fa39c6a26a',\n  targetYear: 2026,\n  status: 'DRAFT',\n});", apiRef: "forecast-search" },
  { fn: "post", signature: "post(path, body, callback?)", description: "Send surplus stock from one facility to another; quantities are in packs.",
    code: "post('/transfers/send', {\n  programId: '418bdc1d-c303-4bd0-b2d3-d8901150a983',\n  supplyingFacilityId: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',\n  receivingFacilityId: 'e6799d64-d10d-4011-b8c2-0e4d4a3f0000',\n  lineItems: [\n    { orderable: { id: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', versionNumber: 1 }, quantity: 40 },\n  ],\n});", apiRef: "transfer-send" },
  { fn: "put", signature: "put(path, body, callback?)", description: "Send a PUT request to update an existing OpenLMIS resource.",
    code: "put('/programs/418bdc1d-c303-4bd0-b2d3-d8901150a983', { name: 'Essential Meds', code: 'PRG001' });", apiRef: "put-program" },
  { fn: "put", signature: "put(path, body, callback?)", description: "Register a trade item and link it to a registered manufacturer by code.",
    code: "put('/tradeItems', {\n  manufacturer: { code: 'CIPLA' },\n  gtin: '04012344',\n  classifications: [{ classificationSystem: 'UNSPSC', classificationId: '51101500' }],\n});", apiRef: "put-trade-item" },
  { fn: "request", signature: "request(method, path, body, options, callback?)", description: "Send a custom HTTP request (any method), e.g. to fetch an OAuth token.",
    code: "request('POST', '/oauth/token?grant_type=client_credentials', {});", apiRef: "ex0" },
];
