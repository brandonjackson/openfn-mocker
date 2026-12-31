import type { UsageExample } from '../types.js';

/**
 * Usage examples for the rapidpro sandbox "Usage" tab: the OpenFn job code for each
 * adaptor function, authored next to this system's seed data so a snippet and the
 * records it reads stay together. Rendered by the sandbox and run end to end by
 * `pnpm test:usage`.
 *
 * None of these functions raises an error when RapidPro refuses a request: the
 * error body becomes `state.data` and the step succeeds. So each example that a
 * bad value could break ends by checking for the uuid of what it made.
 */
const check = "fn(state => {\n  // a refused request does not fail the step, so check for it\n  if (!state.data.uuid) throw new Error(JSON.stringify(state.data));\n  return state;\n});";

export const usage: UsageExample[] = [
  { fn: "addContact", signature: "addContact(params, callback = s => s)", description: "Add a new contact to RapidPro.",
    code: `addContact({\n  name: 'Amara', language: 'eng', urns: ['tel:+23276000010'],\n  groups: ['ANC Mothers'], fields: { district: 'Bo' }\n});\n\n${check}`, apiRef: "addContact" },
  { fn: "upsertContact", signature: "upsertContact(params, callback = s => s)", description: "Create a contact, or update the one that already has the first URN.",
    code: `upsertContact({\n  name: 'Jane Doe', urns: ['tel:+23276000001'],\n  fields: { facility: 'Bo Government Hospital' }\n});\n\n${check}`, apiRef: "upsertContact" },
  { fn: "startFlow", signature: "startFlow(params, callback = s => s)", description: "Start a RapidPro flow for a number of contacts.",
    code: `startFlow({\n  flow: 'f5901b62-ba76-4003-9c62-72fdacc1b7b7',\n  contacts: ['a052b00c-15b3-48e6-9771-edbaa277a353']\n});\n\n${check}`, apiRef: "startFlow" },
  { fn: "sendBroadcast", signature: "sendBroadcast(params, callback = s => s)", description: "Send a message to a list of contacts and/or URNs.",
    code: `sendBroadcast({\n  text: 'Your ANC appointment is tomorrow',\n  urns: ['tel:+23276000002']\n});\n\n${check}`, apiRef: "sendBroadcast" },
];
