import type { UsageExample } from '../types.js';

/**
 * Usage examples for the openboxes sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 */
export const usage: UsageExample[] = [
  { fn: "get", signature: "get(path, options)", description: "Send a GET request to retrieve data from a resource path.",
    code: "get('products', { query: { max: 10 } });", apiRef: "list-products" },
  { fn: "post", signature: "post(path, body, options)", description: "Send a POST request with a body to create or submit data to a resource. A product needs a name, a category and a product type.",
    code: "post('products', {\n  name: 'New product',\n  category: { id: '6361742d657373656e7469616c000000' },\n  productType: { id: 'DEFAULT' },\n});", apiRef: "create-product" },
  { fn: "request", signature: "request(method, path, options)", description: "Perform a flexible HTTP request using any method to a resource path. Listing stock movements needs a direction and an origin or destination.",
    code: "request('GET', '/stockMovements', {\n  query: { direction: 'OUTBOUND', origin: '6c6f632d6465706f742d626f00000000', max: 5 },\n});", apiRef: "list-stock-movements" },
  { fn: "post (resupply from a stock list)", signature: "post(path, body, options)", description: "Create a stock movement whose lines come from a stock list.",
    code: "post('stockMovements', {\n  description: 'Monthly resupply',\n  origin: { id: '6c6f632d6465706f742d626f00000000' },\n  destination: { id: '6c6f632d6e67656c6568756e00000000' },\n  requestedBy: { id: '1' },\n  dateRequested: '04/15/2024', // MM/DD/YYYY\n  stocklist: { id: '73746c2d6e67656c6568756e00000000' },\n});", apiRef: "create-stock-movement" },
  { fn: "get (stock on hand)", signature: "get(path, options)", description: "List a product's stock at a depot, by lot and bin.",
    code: "get('products/70726f642d6163740000000000000000/availableItems', {\n  query: { 'location.id': '6c6f632d6465706f742d626f00000000' },\n});", apiRef: "available-items" },
  { fn: "get (shipment receipts)", signature: "get(path, options)", description: "List the receipts of a shipment (Receiving v2). The shipment id is the stock movement's associations.shipment.id.",
    code: "get('receipts/v2/shipment/7368702d303030310000000000000000');", apiRef: "shipment-receipts" },
  { fn: "post (lot availability)", signature: "post(path, body, options)", description: "Find which depots hold given product lots, and how much.",
    code: "post('products/inventoryItems/getAvailabilityInAllDepots', {\n  productLots: [{ product: '70726f642d6163740000000000000000', lotNumber: 'ACT-2024-A' }],\n});", apiRef: "lot-availability" },
  { fn: "get (user roles)", signature: "get(path, options)", description: "List a user's global roles and location roles.",
    code: "get('users/1/roles');", apiRef: "user-roles" },
];
