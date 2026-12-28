import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import msupply from '../src/systems/msupply/plugin.js';

const boot = async () => {
  const { app, store } = await createSystemServer(msupply, { port: 0 }, { logLevel: 'silent' });
  const gql = async (query: string, variables: Record<string, any> = {}, operationName?: string) => {
    const res = await app.inject({ method: 'POST', url: '/graphql', payload: { query, variables, operationName } });
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  return { app, store, gql };
};
const S = 'store-a';

describe('msupply (Open mSupply GraphQL)', () => {
  it('logs in via authToken and returns a bearer token', async () => {
    const { app, gql } = await boot();
    const q = 'query AuthToken($username: String!, $password: String!) { authToken(username: $username, password: $password) { ... on AuthToken { token } ... on AuthTokenError { error { description } } } }';
    expect((await gql(q, { username: 'admin', password: 'x' })).data.authToken).toEqual({ token: 'mock-msupply-token' });
    expect((await gql(q, { username: 'admin', password: '' })).data.authToken).toEqual({ error: { description: 'Invalid credentials' } });
    await app.close();
  });

  it('returns exactly the selected fields: aliases, fragments, nesting, directives', async () => {
    const { app, gql } = await boot();
    const res = await gql(
      `query q($s: String!, $deep: Boolean = false) {
        found: items(storeId: $s, filter: { code: { equalTo: "AMX500" } }) { ...F }
      }
      fragment F on ItemConnector { nodes { id stats(storeId: $s) { stockOnHand } masterLists(storeId: $s) @include(if: $deep) { code } ... on NameNode { nope } } }`,
      { s: S }
    );
    expect(res).toEqual({ data: { found: { nodes: [{ id: 'item-amox-500', stats: { stockOnHand: 4200 } }] } } });
    await app.close();
  });

  it('refuses a document it cannot run, as the server does: HTTP 200, data null, errors', async () => {
    const { app, gql } = await boot();
    const bogus = await gql(`{ items(storeId: "${S}") { nodes { bogus } } }`);
    expect(bogus.data).toBeNull();
    expect(bogus.errors[0].message).toBe('Unknown field "bogus" on type "ItemNode".');
    expect((await gql('{ nope }')).errors[0].message).toBe('Unknown field "nope" on type "Queries".');
    expect((await gql('{ items(')).errors.length).toBe(1);
    expect((await gql('query q($s: String!) { items(storeId: $s) { totalCount } }')).errors[0].message).toMatch(/\$s/);
    // A filter the mock can't apply is refused rather than ignored.
    expect((await gql(`{ items(storeId: "${S}", filter: { categoryName: "x" }) { totalCount } }`)).errors[0].message).toMatch(/categoryName/);
    await app.close();
  });

  it('runs the operation operationName picks', async () => {
    const { app, gql } = await boot();
    const doc = 'query a { apiVersion } query b { me { username } }';
    expect((await gql(doc, {}, 'b')).data).toEqual({ me: { username: 'admin' } });
    expect((await gql(doc)).errors.length).toBe(1);
    await app.close();
  });

  it('filters, sorts and pages, with totalCount counted before paging', async () => {
    const { app, gql } = await boot();
    const q = `query s($f: StockLineFilterInput, $sort: [StockLineSortInput!], $p: PaginationInput) { stockLines(storeId: "${S}", filter: $f, sort: $sort, page: $p) { totalCount nodes { id } } }`;
    const ids = (r: any) => r.data.stockLines.nodes.map((n: any) => n.id);
    const soon = await gql(q, { f: { expiryDate: { beforeOrEqualTo: '2027-03-31' } }, sort: [{ key: 'expiryDate', desc: false }] });
    expect(ids(soon)).toEqual(['stock-ors-1', 'stock-amox-1', 'stock-measles-1']);
    const paged = await gql(q, { p: { first: 2, offset: 1 } });
    expect([paged.data.stockLines.totalCount, ids(paged).length]).toEqual([5, 2]);
    expect(ids(await gql(q, { f: { itemCodeOrName: { like: 'amox' } } }))).toEqual(['stock-amox-1', 'stock-amox-2']);
    await app.close();
  });

  it('takes an outbound shipment from new to shipped, moving stock', async () => {
    const { app, gql } = await boot();
    const stock = async () => (await gql(`{ stockLines(storeId: "${S}", filter: { id: { equalTo: "stock-para-1" } }) { nodes { availableNumberOfPacks totalNumberOfPacks } } }`)).data.stockLines.nodes[0];
    const created = await gql(
      `mutation { insertOutboundShipment(storeId: "${S}", input: { id: "ship-9", otherPartyId: "customer-1" }) { ... on InvoiceNode { id invoiceNumber status } } }`
    );
    expect(created.data.insertOutboundShipment).toEqual({ id: 'ship-9', invoiceNumber: 3, status: 'NEW' });

    const batch = 'mutation b($input: BatchOutboundShipmentInput!) { batchOutboundShipment(storeId: "store-a", input: $input) { insertOutboundShipmentLines { id response { __typename ... on InsertOutboundShipmentLineError { error { __typename } } } } updateOutboundShipments { response { ... on InvoiceNode { status pickedDatetime shippedDatetime } } } deleteOutboundShipments { id } } }';
    const lines = await gql(batch, {
      input: { insertOutboundShipmentLines: [
        { id: 'l1', invoiceId: 'ship-9', stockLineId: 'stock-para-1', numberOfPacks: 5 },
        { id: 'l2', invoiceId: 'ship-9', stockLineId: 'stock-para-1', numberOfPacks: 500 },
      ] },
    });
    expect(lines.data.batchOutboundShipment.insertOutboundShipmentLines.map((l: any) => l.response.error?.__typename ?? l.response.__typename)).toEqual(['InvoiceLineNode', 'NotEnoughStockForReduction']);
    expect(lines.data.batchOutboundShipment.deleteOutboundShipments).toBeNull();
    expect(await stock()).toEqual({ availableNumberOfPacks: 10, totalNumberOfPacks: 15 });

    const picked = await gql(batch, { input: { updateOutboundShipments: [{ id: 'ship-9', status: 'PICKED' }] } });
    expect(picked.data.batchOutboundShipment.updateOutboundShipments[0].response).toMatchObject({ status: 'PICKED', shippedDatetime: null });
    expect(await stock()).toEqual({ availableNumberOfPacks: 10, totalNumberOfPacks: 10 });

    const back = await gql(`mutation { updateOutboundShipment(storeId: "${S}", input: { id: "ship-9", status: ALLOCATED }) { ... on UpdateOutboundShipmentError { error { __typename } } } }`);
    expect(back.data.updateOutboundShipment.error.__typename).toBe('CannotReverseInvoiceStatus');
    await app.close();
  });

  it('answers a refused write as a typed error inside data', async () => {
    const { app, gql } = await boot();
    const insert = (id: string) =>
      gql(`mutation { insertOutboundShipment(storeId: "${S}", input: { id: "x", otherPartyId: "${id}" }) { __typename ... on InsertOutboundShipmentError { error { __typename description } } } }`);
    expect((await insert('supplier-1')).data.insertOutboundShipment.error.__typename).toBe('OtherPartyNotACustomer');
    expect((await insert('nobody')).data.insertOutboundShipment.error.__typename).toBe('OtherPartyNotVisible');
    await app.close();
  });

  it('puts an inbound shipment on the shelf when it is received', async () => {
    const { app, gql } = await boot();
    const soh = async () => (await gql(`{ items(storeId: "${S}", filter: { id: { equalTo: "item-para-500" } }) { nodes { availableStockOnHand(storeId: "${S}") } } }`)).data.items.nodes[0].availableStockOnHand;
    expect(await soh()).toBe(15000);
    const res = await gql(`mutation { updateInboundShipment(storeId: "${S}", input: { id: "inbound-1", status: RECEIVED }) { ... on InvoiceNode { status deliveredDatetime } } }`);
    expect(res.data.updateInboundShipment.status).toBe('RECEIVED');
    expect(res.data.updateInboundShipment.deliveredDatetime).not.toBeNull();
    expect(await soh()).toBe(25000);
    await app.close();
  });

  it('drafts, fills and sends a request requisition, then locks it', async () => {
    const { app, gql } = await boot();
    const run = async (m: string) => Object.values<any>((await gql(`mutation { ${m} }`)).data)[0];
    expect(await run(`insertRequestRequisition(storeId: "${S}", input: { id: "rq", otherPartyId: "supplier-1", minMonthsOfStock: 6, maxMonthsOfStock: 8 }) { ... on RequisitionNode { status requisitionNumber } }`)).toEqual({ status: 'DRAFT', requisitionNumber: 3 });
    // 750 sachets available at 300 a month; order up to 8 months.
    expect(await run(`insertRequestRequisitionLine(storeId: "${S}", input: { id: "rl", requisitionId: "rq", itemId: "item-ors-sachet" }) { ... on RequisitionLineNode { suggestedQuantity } }`)).toEqual({ suggestedQuantity: 1650 });
    expect(await run(`updateRequestRequisition(storeId: "${S}", input: { id: "rq", status: SENT }) { ... on RequisitionNode { status } }`)).toEqual({ status: 'SENT' });
    expect((await run(`updateRequestRequisitionLine(storeId: "${S}", input: { id: "rl", requestedQuantity: 5 }) { ... on UpdateRequestRequisitionLineError { error { __typename } } }`)).error.__typename).toBe('CannotEditRequisition');
    await app.close();
  });
});
