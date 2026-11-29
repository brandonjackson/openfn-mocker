import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the salesforce system. Paths mirror the REST Data API the
 * jsforce-backed adaptor talks to after login. The `query` example reads the
 * SOQL from `?q=` (the mock parses the sObject after `FROM`); `describe` is a
 * distinct route registered before `/:id` so it isn't mistaken for a record id.
 */
const SOAP_LOGIN = `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:partner.soap.sforce.com">
  <soapenv:Body>
    <urn:login>
      <urn:username>user@example.com</urn:username>
      <urn:password>passwordSECURITYTOKEN</urn:password>
    </urn:login>
  </soapenv:Body>
</soapenv:Envelope>`;

export const guide: SystemGuide = {
  title: 'Salesforce',
  docs: 'https://docs.openfn.org/adaptors/packages/salesforce-docs',
  blurb:
    'Salesforce CRM via the jsforce-backed adaptor: a SOAP username/password login yields a session id, then all data access goes through the REST Data API under /services/data/vXX.X. This mock serves the sObject CRUD routes, describe, and a SOQL query endpoint that parses the sObject name out of the SELECT.',
  auth: 'Username/password (SOAP login → session id)',
  examples: [
    {
      id: 'query',
      method: 'GET',
      path: '/services/data/v50.0/query?q=SELECT+Id,Name+FROM+Account',
      label: 'Run a SOQL query',
    },
    {
      id: 'create',
      method: 'POST',
      path: '/services/data/v50.0/sobjects/Account',
      label: 'Create an Account record',
      body: JSON.stringify({ Name: 'New Co' }, null, 2),
    },
    {
      id: 'retrieve',
      method: 'GET',
      path: '/services/data/v50.0/sobjects/Account/001000000000001AAA',
      label: 'Retrieve an Account by Id',
    },
    {
      id: 'describe',
      method: 'GET',
      path: '/services/data/v50.0/sobjects/Account/describe',
      label: 'Describe the Account sObject',
    },
    {
      id: 'soap-login',
      method: 'POST',
      path: '/services/Soap/u/50.0',
      label: 'Log in with username and password (SOAP, as jsforce does)',
      contentType: 'text/xml',
      body: SOAP_LOGIN,
    },
    {
      id: 'oauth-token',
      method: 'POST',
      path: '/services/oauth2/token',
      label: 'Get an OAuth access token (username-password flow)',
      contentType: 'application/x-www-form-urlencoded',
      body: 'grant_type=password&client_id=mock-client-id&client_secret=mock-client-secret&username=user%40example.com&password=passwordSECURITYTOKEN',
    },
    {
      id: 'update',
      method: 'PATCH',
      path: '/services/data/v50.0/sobjects/Account/001000000000002AAA',
      label: 'Update an Account',
      body: JSON.stringify({ Industry: 'Energy' }, null, 2),
    },
    {
      id: 'upsert',
      method: 'PATCH',
      path: '/services/data/v50.0/composite/sobjects/Account/External_Id__c',
      label: 'Upsert Accounts on an external id (what upsert() sends)',
      body: JSON.stringify(
        { allOrNone: false, records: [{ attributes: { type: 'Account' }, External_Id__c: 'X1', Name: 'Upserted Co' }] },
        null,
        2,
      ),
    },
    {
      id: 'delete-collection',
      method: 'DELETE',
      path: '/services/data/v50.0/composite/sobjects?ids=001000000000009AAA&allOrNone=false',
      label: 'Delete records by id (what destroy() sends)',
    },
    {
      id: 'delete',
      method: 'DELETE',
      path: '/services/data/v50.0/sobjects/Contact/003000000000009AAA',
      label: 'Delete a Contact',
    },
    {
      id: 'versions',
      method: 'GET',
      path: '/services/data',
      label: 'List the API versions the org serves',
    },
    {
      id: 'resources',
      method: 'GET',
      path: '/services/data/v59.0',
      label: 'List the REST resources of one version',
    },
    {
      id: 'describe-global',
      method: 'GET',
      path: '/services/data/v59.0/sobjects',
      label: 'List the objects in the org (Describe Global)',
    },
    {
      id: 'limits',
      method: 'GET',
      path: '/services/data/v59.0/limits',
      label: 'Check org limits (API requests left, storage)',
    },
    {
      id: 'search',
      method: 'GET',
      path: '/services/data/v59.0/search?q=FIND+%7BAcme%7D+IN+ALL+FIELDS+RETURNING+Account(Id%2CName)%2CContact(Id%2CName)',
      label: 'Run a SOSL search',
    },
    {
      id: 'email-simple',
      method: 'POST',
      path: '/services/data/v59.0/actions/standard/emailSimple',
      label: 'Send an email with the emailSimple invocable action',
      body: JSON.stringify(
        { inputs: [{ emailAddresses: 'ada@example.com', emailSubject: 'Hello', emailBody: 'Sent from OpenFn' }] },
        null,
        2,
      ),
    },
    {
      id: 'tooling-query',
      method: 'GET',
      path: '/services/data/v59.0/tooling/query?q=SELECT+Id%2CName%2CApiVersion%2CStatus+FROM+ApexClass',
      label: 'List Apex classes (Tooling API query)',
    },
    {
      id: 'ui-record',
      method: 'GET',
      path: '/services/data/v59.0/ui-api/records/001000000000001AAA?fields=Account.Name,Account.Industry',
      label: 'Get a record with UI API (field values ready for display)',
    },
    {
      id: 'reports',
      method: 'GET',
      path: '/services/data/v59.0/analytics/reports',
      label: 'List recently viewed reports',
    },
  ],
};
