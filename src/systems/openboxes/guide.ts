import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openboxes system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 *
 * Paths are the ones the adaptor calls against a real deployment, whose
 * baseUrl ends in `/api` (e.g. https://demo.openboxes.com/openboxes/api), and
 * the examples run create -> read -> update -> delete so each one works on the
 * record the previous one made. The `…a001`-style ids are fixed so the follow-up
 * requests can address them. A stock movement's id comes from the server, so the
 * preparation steps run on the seeded one that has not shipped (SL-2024-0002).
 */
const PRODUCT = '0000000000000000000000000000a001';
const LOCATION = '0000000000000000000000000000b001';
const SEEDED_MOVEMENT = '736d2d30303031000000000000000000';
// The shipment behind the seeded movement: its `associations.shipment.id`.
const SEEDED_SHIPMENT = '7368702d303030310000000000000000';
const ACT = '70726f642d6163740000000000000000';
const RDT = '70726f642d7264740000000000000000';
const DEPOT = '6c6f632d6465706f742d626f00000000';
const CLINIC = '6c6f632d6e67656c6568756e00000000';
const CATEGORY = '0000000000000000000000000000d001';
const ORGANIZATION = '0000000000000000000000000000e001';
const PERSON = '0000000000000000000000000000f001';
const OPEN_MOVEMENT = '736d2d30303032000000000000000000';
const OPEN_SHIPMENT = '7368702d303030320000000000000000';
const OPEN_LINE = '736d692d303030322d31000000000000';
const STOCKLIST = '73746c2d6e67656c6568756e00000000';
const STOCKLIST_LINE = '736c692d616374000000000000000000';
const EMERGENCY_LIST = '73746c2d656d657267656e6379000000';
const DUPLICATE = '736d2d30303033000000000000000000';
const ORDER = '706f2d30303031000000000000000000';
const json = (body: unknown) => JSON.stringify(body, null, 2);

export const guide: SystemGuide = {
  title: 'OpenBoxes',
  docs: 'https://docs.openfn.org/adaptors/packages/openboxes-docs',
  blurb:
    'Supply-chain & inventory management. Cookie login at POST /api/login (a JSESSIONID the adaptor replays); payloads nest under a `data` key and ids are 32-char hex. The mock runs the resupply workflow: create a stock movement (from a stock list, or line by line), pick it, ship it, and receive it, with stock moving from one location to the other. Also served: products, categories, locations and bins, organizations and people, stock lists, stock levels and the reorder report, and purchase orders. Listing stock movements needs a `direction` and an origin or destination.',
  auth: 'Session cookie (POST /api/login)',
  examples: [
    { id: 'login', method: 'POST', path: '/api/login', label: 'Log in: sets the JSESSIONID session cookie', body: json({ username: 'admin', password: 'mock' }) },
    { id: 'choose-location', method: 'POST', path: `/api/chooseLocation/${DEPOT}`, label: 'Work from Bo District Medical Store' },
    { id: 'status', method: 'GET', path: '/api/status', label: 'Is the server up?' },

    // Products
    { id: 'list-products', method: 'GET', path: '/api/products?max=10', label: 'List products ({ data, totalCount })' },
    { id: 'search-products', method: 'GET', path: '/api/products/search?name=malaria', label: 'Search products by name or code' },
    { id: 'create-category', method: 'POST', path: '/api/categories', label: 'Create a category (answers it bare, with no data key)', body: json({ id: CATEGORY, name: 'Vaccines' }) },
    { id: 'list-categories', method: 'GET', path: '/api/categories', label: 'Categories, with their children' },
    { id: 'get-category', method: 'GET', path: `/api/categories/${CATEGORY}`, label: 'Read a category' },
    {
      id: 'create-product', method: 'POST', path: '/api/products', label: 'Create a product (answers { product })',
      body: json({ id: PRODUCT, productCode: 'SANDBOX-001', name: 'Sandbox Product', category: { id: CATEGORY }, productType: { id: 'DEFAULT' }, unitOfMeasure: 'EA' }),
    },
    { id: 'get-product', method: 'GET', path: `/api/products/${PRODUCT}`, label: 'Read the product back' },
    { id: 'update-product', method: 'POST', path: `/api/products/${PRODUCT}`, label: 'Update the product (POST merges the posted fields)', body: json({ description: 'Updated from the sandbox' }) },
    { id: 'replace-product', method: 'PUT', path: `/api/products/${PRODUCT}`, label: 'Update the product with PUT (same action as POST)', body: json({ pricePerUnit: 1.25 }) },
    { id: 'delete-product', method: 'DELETE', path: `/api/products/${PRODUCT}`, label: 'Delete the product (204)' },
    { id: 'delete-category', method: 'DELETE', path: `/api/categories/${CATEGORY}`, label: 'Delete the category (204)' },

    // Stock on hand
    { id: 'available-items', method: 'GET', path: `/api/products/${ACT}/availableItems?location.id=${DEPOT}`, label: 'Stock of a product at a depot, by lot and bin' },
    { id: 'available-items-many', method: 'GET', path: `/api/products/availableItems?product.id=${ACT}&product.id=${RDT}&location.id=${DEPOT}`, label: 'Stock of several products' },
    { id: 'available-bins', method: 'GET', path: `/api/products/${RDT}/availableBins?location.id=${DEPOT}`, label: 'Bins holding a product' },
    {
      id: 'lot-availability', method: 'POST', path: '/api/products/inventoryItems/getAvailabilityInAllDepots', label: 'Where product lots are in stock, across all depots',
      body: json({ productLots: [{ product: ACT, lotNumber: 'ACT-2024-A' }, { product: RDT, lotNumber: 'RDT-2024-A' }] }),
    },
    { id: 'inventory-levels', method: 'GET', path: `/api/facilities/${DEPOT}/inventory-levels`, label: 'Minimum, reorder and maximum levels of a depot' },
    { id: 'reorder-report', method: 'GET', path: `/api/facilities/${DEPOT}/inventories/reorderReport?inventoryLevelStatus=BELOW_REORDER`, label: 'What needs reordering, and how much' },

    // Locations
    { id: 'list-locations', method: 'GET', path: '/api/locations?locationTypeCode=DEPOT', label: 'Depots' },
    { id: 'location-types', method: 'GET', path: '/api/locations/locationTypes', label: 'Location types' },
    {
      id: 'create-location', method: 'POST', path: '/api/locations', label: 'Create a location',
      body: json({ id: LOCATION, name: 'Sandbox Health Post', locationType: { id: '747970652d7761726400000000000000' } }),
    },
    { id: 'get-location', method: 'GET', path: `/api/locations/${LOCATION}`, label: 'Read the location back' },
    { id: 'update-location', method: 'POST', path: `/api/locations/${LOCATION}`, label: 'Update the location (POST)', body: json({ description: 'Renamed in the sandbox' }) },
    { id: 'replace-location', method: 'PUT', path: `/api/locations/${LOCATION}`, label: 'Update the location (PUT)', body: json({ name: 'Sandbox Health Post (PUT)' }) },
    { id: 'delete-location', method: 'DELETE', path: `/api/locations/${LOCATION}`, label: 'Delete the location (204)' },
    { id: 'internal-locations', method: 'GET', path: `/api/internalLocations?location.id=${DEPOT}`, label: 'Bins of a depot, in short' },
    { id: 'bin-locations', method: 'GET', path: `/api/binLocations?parentLocation.id=${DEPOT}`, label: 'Bins of a depot, in full' },

    // Organizations and people
    { id: 'list-organizations', method: 'GET', path: '/api/organizations?roleType=ROLE_SUPPLIER', label: 'Suppliers' },
    { id: 'create-organization', method: 'POST', path: '/api/organizations', label: 'Create an organization (answers its id)', body: json({ id: ORGANIZATION, name: 'Sandbox Supplies' }) },
    { id: 'get-organization', method: 'GET', path: `/api/organizations/${ORGANIZATION}`, label: 'Read an organization' },
    { id: 'update-organization', method: 'POST', path: `/api/organizations/${ORGANIZATION}`, label: 'Update an organization', body: json({ description: 'Added from the sandbox' }) },
    { id: 'create-person', method: 'POST', path: '/api/persons', label: 'Create a person (201)', body: json({ id: PERSON, firstName: 'Mariama', lastName: 'Conteh', email: 'mariama@example.org' }) },
    { id: 'list-persons', method: 'GET', path: '/api/persons?name=conteh', label: 'Find a person' },
    { id: 'get-person', method: 'GET', path: `/api/persons/${PERSON}`, label: 'Read a person' },
    { id: 'update-person', method: 'POST', path: `/api/persons/${PERSON}`, label: 'Update a person', body: json({ phoneNumber: '+23276000102' }) },
    { id: 'replace-person', method: 'PUT', path: `/api/persons/${PERSON}`, label: 'Deactivate a person (PUT does the same as POST)', body: json({ active: false }) },
    { id: 'delete-person', method: 'DELETE', path: `/api/persons/${PERSON}`, label: 'Delete a person (204)' },
    { id: 'replace-organization', method: 'PUT', path: `/api/organizations/${ORGANIZATION}`, label: 'Rename an organization with PUT', body: json({ name: 'Sandbox Medical Supplies' }) },
    { id: 'delete-organization', method: 'DELETE', path: `/api/organizations/${ORGANIZATION}`, label: 'Delete an organization (204)' },
    { id: 'list-users', method: 'GET', path: '/api/users', label: 'Users' },
    { id: 'user-roles', method: 'GET', path: '/api/users/1/roles', label: 'Global and location roles of the admin user' },

    // Stock lists
    { id: 'list-stocklists', method: 'GET', path: `/api/stocklists?destination=${CLINIC}`, label: 'Stock lists that resupply a clinic' },
    { id: 'get-stocklist', method: 'GET', path: `/api/stocklists/${STOCKLIST}`, label: 'Read a stock list' },
    {
      id: 'create-stocklist', method: 'POST', path: '/api/stocklists', label: 'Create a stock list (201, unpublished)',
      body: json({ name: 'Ngelehun outbreak kit', origin: { id: DEPOT }, destination: { id: CLINIC }, requestedBy: { id: '1' } }),
    },
    { id: 'update-stocklist', method: 'POST', path: `/api/stocklists/${STOCKLIST}`, label: 'Rename a stock list', body: json({ name: 'Ngelehun monthly resupply 2024' }) },
    {
      id: 'create-stocklist-item', method: 'POST', path: '/api/stocklistItems?product.id=70726f642d6f72730000000000000000', label: 'Add a product to a stock list',
      body: json({ stocklistId: STOCKLIST, maxQuantity: 200 }),
    },
    { id: 'get-stocklist-item', method: 'GET', path: `/api/stocklistItems/${STOCKLIST_LINE}`, label: 'Read a stock list line' },
    { id: 'update-stocklist-item', method: 'PUT', path: `/api/stocklistItems/${STOCKLIST_LINE}`, label: 'Change its quantity', body: json({ maxQuantity: 600 }) },
    { id: 'raise-stocklist-item', method: 'POST', path: `/api/stocklistItems/${STOCKLIST_LINE}`, label: 'Change it with POST, as the web client does', body: json({ maxQuantity: 650 }) },
    { id: 'delete-stocklist-item', method: 'DELETE', path: '/api/stocklistItems/736c692d726474000000000000000000', label: 'Take a product off a stock list' },
    { id: 'publish-stocklist', method: 'POST', path: `/api/stocklists/${EMERGENCY_LIST}/publish`, label: 'Publish a stock list, so it can be ordered from' },
    { id: 'replace-stocklist', method: 'PUT', path: `/api/stocklists/${EMERGENCY_LIST}`, label: 'Hand a stock list to another depot', body: json({ name: 'Ngelehun emergency kit', origin: { id: '6c6f632d6465706f742d6b656e656d61' } }) },
    { id: 'unpublish-stocklist', method: 'POST', path: `/api/stocklists/${EMERGENCY_LIST}/unpublish`, label: 'Withdraw a stock list' },
    { id: 'delete-stocklist', method: 'DELETE', path: `/api/stocklists/${EMERGENCY_LIST}`, label: 'Delete a stock list and its lines (204)' },

    // Stock movements
    { id: 'list-stock-movements', method: 'GET', path: `/api/stockMovements?direction=OUTBOUND&origin=${DEPOT}&max=5`, label: 'Stock movements leaving a depot' },
    { id: 'list-inbound', method: 'GET', path: `/api/stockMovements?direction=INBOUND&destination=${CLINIC}&receiptStatusCode=PARTIALLY_RECEIVED`, label: 'Deliveries a clinic has partly received' },
    { id: 'get-stock-movement', method: 'GET', path: `/api/stockMovements/${SEEDED_MOVEMENT}`, label: 'Read a stock movement (seeded SL-2024-0001)' },
    { id: 'stock-movement-items', method: 'GET', path: `/api/stockMovements/${SEEDED_MOVEMENT}/stockMovementItems`, label: 'Line items of a stock movement' },
    {
      id: 'create-stock-movement', method: 'POST', path: '/api/stockMovements', label: 'Create a stock movement from a stock list (201)',
      body: json({ description: 'April resupply', origin: { id: DEPOT }, destination: { id: CLINIC }, requestedBy: { id: '1' }, dateRequested: '04/15/2024', stocklist: { id: STOCKLIST } }),
    },
    {
      id: 'update-items', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/updateItems`, label: 'Add a line to a stock movement',
      body: json({ lineItems: [{ product: { id: RDT }, quantityRequested: 100, sortOrder: 100 }] }),
    },
    {
      id: 'revise-items', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/reviseItems`, label: 'Cut a requested quantity, giving a reason',
      body: json({ lineItems: [{ id: OPEN_LINE, quantityRevised: 350, reasonCode: 'LOW_STOCK' }] }),
    },
    { id: 'reason-codes', method: 'GET', path: '/api/reasonCodes', label: 'Reasons a quantity can be changed for' },
    { id: 'reason-code', method: 'GET', path: '/api/reasonCodes/LOW_STOCK', label: 'Read one reason' },
    { id: 'line-item', method: 'GET', path: `/api/stockMovementItems/${OPEN_LINE}`, label: 'Read one line' },
    { id: 'line-items', method: 'GET', path: `/api/stockMovementItems?stockMovement.id=${OPEN_MOVEMENT}`, label: 'Every line of a stock movement' },
    { id: 'update-requisition', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/updateRequisition`, label: 'Change its header (302 to the stock movement)', body: json({ description: 'April resupply' }) },
    {
      id: 'update-shipment', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/updateShipment`, label: 'Set the driver and expected delivery date',
      body: json({ driverName: 'Sahr Bangura', trackingNumber: 'TRK-88', expectedDeliveryDate: '04/16/2024' }),
    },
    { id: 'pick', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/status`, label: 'Pick it (first expiry, first out)', body: json({ status: 'PICKING', createPicklist: true }) },
    { id: 'dispatch', method: 'POST', path: `/api/stockMovements/${OPEN_MOVEMENT}/status`, label: 'Ship it (stock leaves the depot)', body: json({ status: 'DISPATCHED' }) },
    { id: 'movement-status', method: 'GET', path: `/api/stockMovements/${OPEN_MOVEMENT}/status`, label: 'Its status is now ISSUED' },
    { id: 'documents', method: 'GET', path: `/api/stockMovements/${OPEN_MOVEMENT}/documents`, label: 'Its documents (delivery note, pick list)' },
    { id: 'remove-item', method: 'DELETE', path: '/api/stockMovementItems/736d692d303030332d32000000000000/removeItem', label: 'Remove one line from a stock movement entered twice' },
    { id: 'remove-all-items', method: 'DELETE', path: `/api/stockMovements/${DUPLICATE}/removeAllItems`, label: 'Remove all its lines' },
    { id: 'delete-stock-movement', method: 'DELETE', path: `/api/stockMovements/${DUPLICATE}`, label: 'Delete it (only before it ships)' },

    // Receiving
    { id: 'to-receive', method: 'GET', path: `/api/partialReceiving/${OPEN_SHIPMENT}`, label: 'What is left to receive of the shipment' },
    {
      id: 'receive', method: 'POST', path: `/api/partialReceiving/${OPEN_SHIPMENT}`, label: 'Receive part of it (stock reaches the clinic)',
      body: json({ receiptStatus: 'COMPLETED', dateDelivered: '04/16/2024 09:30 Z', containers: [{ shipmentItems: [{ shipmentItemId: OPEN_LINE, quantityReceiving: 300, comment: 'One carton short' }] }] }),
    },
    { id: 'shipment-receipts', method: 'GET', path: `/api/receipts/v2/shipment/${SEEDED_SHIPMENT}`, label: 'Receipts of the shipment behind SL-2024-0001 (Receiving v2)' },

    // Purchase orders
    { id: 'purchase-orders', method: 'GET', path: '/api/purchaseOrders?status=PLACED', label: 'Purchase orders placed with suppliers' },
    { id: 'purchase-order', method: 'GET', path: `/api/purchaseOrders/${ORDER}`, label: 'Read a purchase order with its lines' },
    { id: 'logout', method: 'POST', path: '/api/logout', label: 'Log out' },
  ],
};
