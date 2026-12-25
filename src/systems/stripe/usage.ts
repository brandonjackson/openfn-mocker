import type { UsageExample } from '../types.js';

/**
 * Usage examples for the stripe sandbox "Usage" tab. The adaptor's list/get verbs
 * and its `http` helpers take a resource path relative to the /v1 base and return
 * the parsed Stripe response.
 */
export const usage: UsageExample[] = [
  {
    fn: 'list',
    signature: 'list(path, options?)',
    description: 'List objects for a Stripe resource (e.g. customers).',
    code: "list('customers', { email: 'jane@example.com', limit: 1 });",
    apiRef: 'findCustomerByEmail',
  },
  {
    fn: 'get',
    signature: 'get(resource, id)',
    description: 'Retrieve a single Stripe object by resource and id.',
    code: "get('customers', 'cus_seed01');",
    apiRef: 'getCustomer',
  },
  {
    fn: 'http.get',
    signature: 'http.get(path, options?)',
    description: 'GET any Stripe path; options are sent as the query string.',
    code: "http.get('balance');",
    apiRef: 'getBalance',
  },
];
