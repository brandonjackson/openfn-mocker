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
  { fn: "post", signature: "post(path, body, options)", description: "Send a POST request with a body to create or submit data to a resource.",
    code: "post('products', { name: 'New product', description: 'A new product' });", apiRef: "create-product" },
  { fn: "request", signature: "request(method, path, options)", description: "Perform a flexible HTTP request using any method to a resource path.",
    code: "request('GET', '/stockMovements', { query: { max: 5 } });", apiRef: "list-stock-movements" },
  { fn: "get (shipment receipts)", signature: "get(path, options)", description: "List the receipts of a shipment (Receiving v2). The shipment id is the stock movement's associations.shipment.id.",
    code: "get('receipts/v2/shipment/7368702d303030310000000000000000');", apiRef: "shipment-receipts" },
  { fn: "post (lot availability)", signature: "post(path, body, options)", description: "Find which depots hold given product lots, and how much.",
    code: "post('products/inventoryItems/getAvailabilityInAllDepots', {\n  productLots: [{ product: '70726f642d6163740000000000000000', lotNumber: 'ACT-2024-A' }],\n});", apiRef: "lot-availability" },
  { fn: "get (user roles)", signature: "get(path, options)", description: "List a user's global roles and location roles.",
    code: "get('users/1/roles');", apiRef: "user-roles" },
];
