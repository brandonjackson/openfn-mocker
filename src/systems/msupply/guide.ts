import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the msupply system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links. Every request
 * is a POST to the single GraphQL endpoint; the document says what it does.
 *
 * The examples run in order, so later ones work on the records earlier ones
 * made (`shipment-1`, `receipt-1`, `order-1`, `patient-2`).
 */
const gql = (id: string, label: string, query: string, variables: Record<string, unknown> = {}) => ({
  id,
  label,
  method: 'POST' as const,
  path: '/graphql',
  body: JSON.stringify({ query, variables }, null, 2),
});
const storeId = 'store-a';

export const guide: SystemGuide = {
  title: 'mSupply / Open mSupply',
  docs: 'https://docs.openfn.org/adaptors/packages/msupply-docs',
  blurb:
    'Open-source pharmaceutical supply-chain & inventory management over a single GraphQL endpoint (POST /graphql). The adaptor logs in with an authToken query (or a pre-supplied token), then sends its query as a Bearer request. The mock runs the document you send and answers just the fields you select: stock, items, shipments, requisitions, patients and cold-chain breaches for one store (store-a). Stock moves as shipments are picked and received. A refused write comes back inside `data` as a typed error, and an unknown field as `errors`, both with HTTP 200.',
  auth: 'Bearer (GraphQL authToken)',
  examples: [
    gql('auth', 'Login: authToken → { token }',
      'query AuthToken($username: String!, $password: String!) { authToken(username: $username, password: $password) { ... on AuthToken { token } } }',
      { username: 'admin', password: 'secret' }),
    gql('me', 'Who am I, and which stores can I use?',
      '{ me { ... on UserNode { username defaultStore { id name } stores { nodes { id code name } } } } }'),
    gql('version', 'API version', '{ apiVersion }'),
    gql('stores', 'Stores', '{ stores { ... on StoreConnector { totalCount nodes { id code storeName } } } }'),

    // Stock
    gql('items', 'getItemsWithStats: catalogue items + stock stats',
      'query itemsWithStats($storeId: String!) { items(storeId: $storeId, sort: { key: name }) { ... on ItemConnector { totalCount nodes { id code name unitName stats(storeId: $storeId) { averageMonthlyConsumption availableStockOnHand availableMonthsOfStockOnHand } } } } }',
      { storeId }),
    gql('query', 'query: run any GraphQL request', `query { items(storeId: "${storeId}") { ... on ItemConnector { totalCount } } }`),
    gql('stock-lines', 'Batches in stock, soonest to expire first',
      'query stockLines($storeId: String!, $filter: StockLineFilterInput, $sort: [StockLineSortInput!]) { stockLines(storeId: $storeId, filter: $filter, sort: $sort) { ... on StockLineConnector { totalCount nodes { id itemName batch expiryDate packSize availableNumberOfPacks locationName } } } }',
      { storeId, filter: { isAvailable: true }, sort: [{ key: 'expiryDate', desc: false }] }),
    gql('master-lists', 'Master lists (which items a programme uses)',
      'query lists($storeId: String!) { masterLists(storeId: $storeId) { ... on MasterListConnector { nodes { id code name linesCount } } } }', { storeId }),
    gql('locations', 'Storage locations',
      'query locations($storeId: String!) { locations(storeId: $storeId) { ... on LocationConnector { nodes { id code name onHold } } } }', { storeId }),
    gql('names', 'Suppliers visible to the store',
      'query names($storeId: String!, $filter: NameFilterInput) { names(storeId: $storeId, filter: $filter) { ... on NameConnector { nodes { id code name isSupplier } } } }',
      { storeId, filter: { isSupplier: true } }),

    // Outbound shipments
    gql('insert', 'insertOutboundShipment: create a shipment',
      'mutation insertOutboundShipment($id: String!, $otherPartyId: String!, $storeId: String!) { insertOutboundShipment(storeId: $storeId, input: {id: $id, otherPartyId: $otherPartyId}) { __typename ... on InvoiceNode { id invoiceNumber status } ... on InsertOutboundShipmentError { error { description } } } }',
      { id: 'shipment-1', otherPartyId: 'customer-1', storeId }),
    gql('insert-line', 'Add stock to the shipment (reserves the packs)',
      'mutation addLine($storeId: String!, $input: InsertOutboundShipmentLineInput!) { insertOutboundShipmentLine(storeId: $storeId, input: $input) { __typename ... on InvoiceLineNode { id itemName batch numberOfPacks } ... on InsertOutboundShipmentLineError { error { description } } } }',
      { storeId, input: { id: 'shipment-1-line-1', invoiceId: 'shipment-1', stockLineId: 'stock-para-1', numberOfPacks: 2 } }),
    gql('update-line', 'Change how many packs a line ships',
      'mutation updateLine($storeId: String!, $input: UpdateOutboundShipmentLineInput!) { updateOutboundShipmentLine(storeId: $storeId, input: $input) { __typename ... on InvoiceLineNode { id numberOfPacks } ... on UpdateOutboundShipmentLineError { error { description } } } }',
      { storeId, input: { id: 'shipment-1-line-1', numberOfPacks: 3 } }),
    gql('upsert', 'upsertOutboundShipment: add a line and pick the shipment in one call',
      'mutation upsertOutboundShipment($storeId: String!, $input: BatchOutboundShipmentInput!) { batchOutboundShipment(storeId: $storeId, input: $input) { __typename insertOutboundShipmentLines { id response { ... on InvoiceLineNode { itemName numberOfPacks } ... on InsertOutboundShipmentLineError { error { description } } } } updateOutboundShipments { id response { ... on InvoiceNode { status pickedDatetime } ... on UpdateOutboundShipmentError { error { description } } } } } }',
      {
        storeId,
        input: {
          insertOutboundShipmentLines: [{ id: 'shipment-1-line-2', invoiceId: 'shipment-1', stockLineId: 'stock-ors-1', numberOfPacks: 1 }],
          updateOutboundShipments: [{ id: 'shipment-1', status: 'PICKED' }],
        },
      }),
    gql('delete-line', 'Remove a line (its packs return to stock)',
      'mutation deleteLine($storeId: String!, $input: DeleteOutboundShipmentLineInput!) { deleteOutboundShipmentLine(storeId: $storeId, input: $input) { __typename ... on DeleteResponse { id } ... on DeleteOutboundShipmentLineError { error { description } } } }',
      { storeId, input: { id: 'shipment-1-line-2' } }),
    gql('ship', 'Mark the shipment as shipped',
      'mutation ship($storeId: String!, $input: UpdateOutboundShipmentInput!) { updateOutboundShipment(storeId: $storeId, input: $input) { __typename ... on InvoiceNode { id status shippedDatetime } ... on UpdateOutboundShipmentError { error { description } } } }',
      { storeId, input: { id: 'shipment-1', status: 'SHIPPED', transportReference: 'TRUCK-12' } }),
    gql('invoice', 'Read a shipment with its lines',
      'query invoice($storeId: String!, $id: String!) { invoice(storeId: $storeId, id: $id) { __typename ... on InvoiceNode { invoiceNumber status otherPartyName pricing { totalAfterTax } lines { nodes { itemName batch packSize numberOfPacks } } } ... on NodeError { error { description } } } }',
      { storeId, id: 'shipment-1' }),
    gql('invoices', 'Shipments sent since a date',
      'query invoices($storeId: String!, $filter: InvoiceFilterInput) { invoices(storeId: $storeId, filter: $filter) { ... on InvoiceConnector { totalCount nodes { id invoiceNumber type status otherPartyName shippedDatetime } } } }',
      { storeId, filter: { type: { equalTo: 'OUTBOUND_SHIPMENT' }, shippedDatetime: { afterOrEqualTo: '2026-11-01T00:00:00Z' } } }),
    gql('invoice-lines', 'Lines issued, across shipments',
      'query lines($storeId: String!, $filter: InvoiceLineFilterInput) { invoiceLines(storeId: $storeId, filter: $filter) { ... on InvoiceLineConnector { totalCount nodes { invoiceId itemCode numberOfPacks packSize } } } }',
      { storeId, filter: { type: { equalTo: 'STOCK_OUT' } } }),
    gql('insert-draft', 'Create a second shipment, by mistake',
      'mutation draft($storeId: String!, $input: InsertOutboundShipmentInput!) { insertOutboundShipment(storeId: $storeId, input: $input) { ... on InvoiceNode { id status } } }',
      { storeId, input: { id: 'shipment-2', otherPartyId: 'customer-2' } }),
    gql('delete-shipment', 'Delete it (only an empty, unshipped one can go)',
      'mutation del($storeId: String!, $id: String!) { deleteOutboundShipment(storeId: $storeId, id: $id) { __typename ... on DeleteResponse { id } ... on DeleteOutboundShipmentError { error { description } } } }',
      { storeId, id: 'shipment-2' }),

    // Inbound shipments
    gql('insert-inbound', 'Record a delivery from a supplier',
      'mutation receive($storeId: String!, $input: InsertInboundShipmentInput!) { insertInboundShipment(storeId: $storeId, input: $input) { __typename ... on InvoiceNode { id invoiceNumber status } ... on InsertInboundShipmentError { error { description } } } }',
      { storeId, input: { id: 'receipt-1', otherPartyId: 'supplier-1', theirReference: 'CMS-DN-7790' } }),
    gql('insert-inbound-line', 'Add a delivered batch',
      'mutation addBatch($storeId: String!, $input: InsertInboundShipmentLineInput!) { insertInboundShipmentLine(storeId: $storeId, input: $input) { __typename ... on InvoiceLineNode { id itemName batch numberOfPacks } ... on InsertInboundShipmentLineError { error { description } } } }',
      { storeId, input: { id: 'receipt-1-line-1', invoiceId: 'receipt-1', itemId: 'item-ors-sachet', batch: 'ORS-2611', expiryDate: '2028-11-30', packSize: 50, numberOfPacks: 20, costPricePerPack: 5, sellPricePerPack: 5 } }),
    gql('receive-inbound', 'Receive the delivery (its batches enter stock)',
      'mutation received($storeId: String!, $input: UpdateInboundShipmentInput!) { updateInboundShipment(storeId: $storeId, input: $input) { __typename ... on InvoiceNode { id status receivedDatetime } ... on UpdateInboundShipmentError { error { description } } } }',
      { storeId, input: { id: 'receipt-1', status: 'RECEIVED' } }),

    // Requisitions
    gql('insert-requisition', 'Draft an order to a supplier',
      'mutation order($storeId: String!, $input: InsertRequestRequisitionInput!) { insertRequestRequisition(storeId: $storeId, input: $input) { __typename ... on RequisitionNode { id requisitionNumber status } ... on InsertRequestRequisitionError { error { description } } } }',
      { storeId, input: { id: 'order-1', otherPartyId: 'supplier-1', maxMonthsOfStock: 6, minMonthsOfStock: 4 } }),
    gql('insert-requisition-line', 'Add an item: the server suggests a quantity',
      'mutation orderLine($storeId: String!, $input: InsertRequestRequisitionLineInput!) { insertRequestRequisitionLine(storeId: $storeId, input: $input) { __typename ... on RequisitionLineNode { id itemName availableStockOnHand averageMonthlyConsumption suggestedQuantity } ... on InsertRequestRequisitionLineError { error { description } } } }',
      { storeId, input: { id: 'order-1-line-1', requisitionId: 'order-1', itemId: 'item-measles-vac' } }),
    gql('update-requisition-line', 'Set the quantity to order',
      'mutation quantity($storeId: String!, $input: UpdateRequestRequisitionLineInput!) { updateRequestRequisitionLine(storeId: $storeId, input: $input) { __typename ... on RequisitionLineNode { id requestedQuantity } ... on UpdateRequestRequisitionLineError { error { description } } } }',
      { storeId, input: { id: 'order-1-line-1', requestedQuantity: 160 } }),
    gql('send-requisition', 'Send the order',
      'mutation send($storeId: String!, $input: UpdateRequestRequisitionInput!) { updateRequestRequisition(storeId: $storeId, input: $input) { __typename ... on RequisitionNode { id status sentDatetime } ... on UpdateRequestRequisitionError { error { description } } } }',
      { storeId, input: { id: 'order-1', status: 'SENT' } }),
    gql('requisition', 'Read an order with its lines',
      'query requisition($storeId: String!, $id: String!) { requisition(storeId: $storeId, id: $id) { __typename ... on RequisitionNode { requisitionNumber status otherPartyName lines { nodes { itemName requestedQuantity } } } ... on RecordNotFound { description } } }',
      { storeId, id: 'order-1' }),
    gql('requisitions', 'Orders sent to suppliers',
      'query requisitions($storeId: String!, $filter: RequisitionFilterInput) { requisitions(storeId: $storeId, filter: $filter) { ... on RequisitionConnector { totalCount nodes { id requisitionNumber type status otherPartyName sentDatetime } } } }',
      { storeId, filter: { status: { equalTo: 'SENT' } } }),

    // Patients
    gql('insert-patient', 'Register a patient',
      'mutation insertPatient($storeId: String!, $input: InsertPatientInput!) { insertPatient(storeId: $storeId, input: $input) { ... on PatientNode { id code name } } }',
      { storeId, input: { id: 'patient-2', code: 'NIN-100201', firstName: 'Mohamed', lastName: 'Sesay', gender: 'MALE', dateOfBirth: '1984-09-30' } }),
    gql('update-patient', 'Update a patient',
      'mutation updatePatient($storeId: String!, $input: UpdatePatientInput!) { updatePatient(storeId: $storeId, input: $input) { ... on PatientNode { id phone } } }',
      { storeId, input: { id: 'patient-2', code: 'NIN-100201', phone: '+232 76 000 302' } }),
    gql('patients', 'Find a patient by code',
      'query patients($storeId: String!, $filter: PatientFilterInput) { patients(storeId: $storeId, filter: $filter) { ... on PatientConnector { totalCount nodes { id code firstName lastName dateOfBirth } } } }',
      { storeId, filter: { code: { equalTo: 'NIN-100200' } } }),
    gql('patient', 'Read one patient',
      'query patient($storeId: String!, $patientId: String!) { patient(storeId: $storeId, patientId: $patientId) { id name gender dateOfBirth phone } }', { storeId, patientId: 'patient-1' }),

    // Cold chain
    gql('breaches', 'Unacknowledged cold-chain breaches',
      'query breaches($storeId: String!, $filter: TemperatureBreachFilterInput) { temperatureBreaches(storeId: $storeId, filter: $filter) { ... on TemperatureBreachConnector { totalCount nodes { id type startDatetime endDatetime maxOrMinTemperature sensor { name serial } location { name } } } } }',
      { storeId, filter: { unacknowledged: true } }),
    gql('sensors', 'Fridge sensors',
      'query sensors($storeId: String!) { sensors(storeId: $storeId) { ... on SensorConnector { nodes { id name serial isActive batteryLevel breach } } } }', { storeId }),
  ],
};
