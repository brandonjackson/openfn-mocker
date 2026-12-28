import type { DataStore } from '../../store.js';
import { ADMIN_USER_ID } from './seed.js';

/**
 * Renders the flat records of the store in OpenBoxes' JSON, following each
 * class's `toJson()` or its marshaller in the vendor's BootStrap.groovy
 * (shapes: openfn-api-specs, `openboxes`). Two things surprise callers and are
 * kept: keys with dots ("product.id") are literal, and dates come in several
 * formats, often MM/dd/yyyy.
 */
export type Row = Record<string, any>;

/** 2024-03-10… -> 03/10/2024 */
export const usDate = (iso: string | null | undefined): string | null => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : null);
/** `MM/dd/yyyy HH:mm XXX` */
export const usDateTime = (iso: string | null | undefined): string | null => (iso ? `${usDate(iso)} ${iso.slice(11, 16) || '00:00'} Z` : null);
/** What a request may send as a date: MM/dd/yyyy or ISO. */
export const parseDate = (v: unknown): string | null => {
  const us = /^(\d\d)\/(\d\d)\/(\d{4})(?: (\d\d:\d\d))?/.exec(String(v ?? ''));
  if (us) return `${us[3]}-${us[1]}-${us[2]}${us[4] ? `T${us[4]}:00Z` : ''}`;
  return /^\d{4}-\d\d-\d\d/.test(String(v ?? '')) ? String(v) : null;
};
/** `MMM dd, yyyy` */
const longDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' });

/** How a requisition status shows as a stock movement status (StockMovementStatusCode). */
const STATUS_CODE: Record<string, string> = { VERIFYING: 'VALIDATED', CHECKING: 'PACKED', ISSUED: 'DISPATCHED' };

export function buildViews(store: DataStore) {
  const get = (collection: string, id: unknown): Row | undefined => (id ? store.get(collection, String(id)) : undefined);
  const where = (collection: string, test: (r: Row) => boolean): Row[] => store.list(collection, test);

  const locationType = (id: unknown) => {
    const t = get('locationTypes', id);
    return t ? { id: t.id, name: t.name, description: t.description, locationTypeCode: t.locationTypeCode } : null;
  };
  const activities = (l: Row): string[] => l.supportedActivities ?? get('locationTypes', l.typeId)?.supportedActivities ?? [];
  const isDepot = (l: Row) => get('locationTypes', l.typeId)?.locationTypeCode === 'DEPOT';

  const organization = (o: Row): Row => ({
    id: o.id, name: o.name, displayName: `${o.code} - ${o.name}`, description: o.description, code: o.code, dateCreated: o.dateCreated, lastUpdated: o.lastUpdated,
    defaultLocation: null, partyType: { id: '1', name: 'Organization', code: 'ORG', partyTypeCode: 'ORGANIZATION' },
    roles: o.roleType ? [{ id: `${o.id.slice(0, 31)}r`, roleType: o.roleType, startDate: null, endDate: null }] : [], sequences: null,
  });

  const location = (l: Row): Row => {
    const has = (code: string) => activities(l).includes(code);
    const parent = get('locations', l.parentId);
    const org = get('organizations', l.organizationId);
    return {
      id: l.id, name: l.name, description: l.description ?? null, locationNumber: l.locationNumber ?? null, locationGroup: null,
      parentLocation: parent ? location(parent) : null, locationType: locationType(l.typeId), sortOrder: l.sortOrder ?? null,
      hasBinLocationSupport: has('PICK_STOCK') || has('PUTAWAY_STOCK'), hasPackingSupport: has('PACK_SHIPMENT'), hasPartialReceivingSupport: has('PARTIAL_RECEIVING'),
      hasCentralPurchasingEnabled: has('ENABLE_CENTRAL_PURCHASING'), organizationName: org?.name ?? null, organizationCode: org?.code ?? null, backgroundColor: 'FFFFFF',
      zoneName: null, zoneId: null, active: l.active ?? true, organization: org ? organization(org) : null, manager: null, address: null, supportedActivities: activities(l),
    };
  };
  const locationSimple = (l: Row): Row => ({ id: l.id, name: l.name, locationNumber: l.locationNumber ?? null, active: l.active ?? true });

  const person = (p: Row): Row => ({
    id: p.id, name: [p.firstName, p.lastName].filter(Boolean).join(' '), firstName: p.firstName, lastName: p.lastName, email: p.email ?? null, username: p.username ?? null,
    ...(p.username ? { roles: p.roles ?? [] } : {}),
  });
  const personOf = (id: unknown): Row | null => {
    const p = get('persons', id);
    return p ? person(p) : null;
  };
  /** A person as Receiving v2 renders one (PersonDto). */
  const personSummary = (p: Row): Row => ({
    id: p.id, name: person(p).name, email: p.email, phoneNumber: p.phoneNumber, dateCreated: '2024-01-02T09:00:00Z', lastUpdated: '2024-01-02T09:00:00Z', active: p.active ?? true,
  });

  const category = (c: Row): Row => ({
    id: c.id, description: c.description ?? null, name: c.name, version: 0, dateCreated: '2024-01-02T09:00:00Z', lastUpdated: '2024-01-02T09:00:00Z', sortOrder: c.sortOrder ?? 0, deleted: false,
    isRoot: !c.parentId, categories: where('categories', (x) => x.parentId === c.id).map(category),
  });

  const product = (p: Row): Row => ({
    id: p.id, productCode: p.productCode, name: p.name, description: p.description ?? null, category: get('categories', p.categoryId)?.name ?? null, unitOfMeasure: p.unitOfMeasure ?? null,
    pricePerUnit: p.pricePerUnit ?? null, dateCreated: p.dateCreated, lastUpdated: p.lastUpdated, updatedBy: 'Mr Administrator', color: p.color ?? null, handlingIcons: [],
    lotAndExpiryControl: p.lotAndExpiryControl ?? false, active: p.active ?? true, displayNames: { default: null },
  });

  /** One row per lot and bin at a location: quantity on hand, less what open stock movements have picked. */
  const availableItems = (productIds: string[], locationId: string): Row[] =>
    where('stock', (s) => s.locationId === locationId && productIds.includes(get('lots', s.lotId)!.productId)).map((s) => {
      const lot = get('lots', s.lotId)!;
      const p = get('products', lot.productId)!;
      const picked = where('movementLines', (l) => l.lotId === lot.id && l.quantityPicked !== null).filter((l) => {
        const m = get('stockMovements', l.movementId);
        return m?.originId === locationId && m.status !== 'ISSUED';
      });
      const taken = picked.reduce((n, l) => n + l.quantityPicked, 0);
      const b = get('locations', s.binId);
      return {
        'inventoryItem.id': lot.id, 'product.name': p.name, product: product(p), productCode: p.productCode, lotNumber: lot.lotNumber, expirationDate: usDate(lot.expirationDate),
        binLocation: b ? location(b) : null, zone: null, quantityAvailable: Math.max(0, s.quantity - taken), quantityOnHand: s.quantity,
        status: s.quantity - taken > 0 ? 'AVAILABLE' : 'PICKED', pickedRequisitionNumbers: picked.map((l) => get('stockMovements', l.movementId)!.identifier).join(','),
        'binLocation.id': b?.id ?? null, 'binLocation.name': b?.name ?? null,
      };
    });

  // ------------------------------------------------------- stock movements

  const linesOf = (movementId: string) => where('movementLines', (l) => l.movementId === movementId).sort((a, b) => a.sortOrder - b.sortOrder);
  const receiptsOf = (shipmentId: string, status: string) => where('receipts', (r) => r.shipmentId === shipmentId && r.receiptStatus === status);
  const quantityOf = (l: Row): number => l.quantityPicked ?? l.quantityRevised ?? l.quantityRequested ?? 0;
  /** Quantity of a line on completed receipts. */
  const received = (l: Row, shipmentId: string, key: 'quantityReceived' | 'quantityCanceled' = 'quantityReceived'): number =>
    receiptsOf(shipmentId, 'RECEIVED').flatMap((r) => r.items as Row[]).filter((i) => i.lineId === l.id).reduce((n, i) => n + (i[key] ?? 0), 0);

  const shipmentStatus = (m: Row): string => {
    if (m.status !== 'ISSUED') return 'PENDING';
    if (!receiptsOf(m.shipmentId, 'RECEIVED').length) return 'SHIPPED';
    const open = linesOf(m.id).some((l) => received(l, m.shipmentId) + received(l, m.shipmentId, 'quantityCanceled') < quantityOf(l));
    return open ? 'PARTIALLY_RECEIVED' : 'RECEIVED';
  };

  const movementLocation = (id: string, origin: boolean): Row => {
    const l = get('locations', id)!;
    const org = get('organizations', l.organizationId);
    return {
      id: l.id, name: l.name, locationNumber: l.locationNumber ?? null, locationType: locationType(l.typeId), locationGroup: null, organizationName: org?.name ?? null,
      organizationCode: org?.code ?? null, ...(origin ? { isDepot: isDepot(l) } : {}), supportedActivities: activities(l),
    };
  };
  /** StockMovement.generateName: BO-DMS-NG-CHC-10Mar2024-Description, without spaces. */
  const movementName = (m: Row): string => {
    const label = (id: string) => get('locations', id)?.locationNumber ?? get('locations', id)?.name;
    const [y, mo, d] = m.dateRequested.slice(0, 10).split('-');
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(mo) - 1];
    return [label(m.originId), label(m.destinationId), `${d}${month}${y}`, get('stocklists', m.stocklistId)?.name, m.trackingNumber, m.description].filter(Boolean).join('-').replace(/ /g, '');
  };

  const movementLine = (l: Row): Row => {
    const p = get('products', l.productId);
    const lot = get('lots', l.lotId);
    return {
      id: l.id, version: 0, productCode: p?.productCode ?? null, product: p ? product(p) : null, lotNumber: lot?.lotNumber ?? null, expirationDate: usDate(lot?.expirationDate),
      palletName: l.palletName, boxName: l.boxName, statusCode: l.quantityRevised === 0 ? 'CANCELED' : l.quantityRevised !== null ? 'CHANGED' : 'APPROVED',
      quantityRequested: l.quantityRequested, quantityAllowed: null, quantityCanceled: null, quantityRevised: l.quantityRevised, quantityPicked: l.quantityPicked, unitOfMeasure: p?.unitOfMeasure ?? null,
      quantityRequired: l.quantityRevised ?? l.quantityRequested, reasonCode: l.reasonCode, comments: l.comments, recipient: personOf(l.recipientId), substitutionItems: [], sortOrder: l.sortOrder,
      inventoryItem: lot ? { id: lot.id, lotNumber: lot.lotNumber, expirationDate: usDate(lot.expirationDate), quantity: null } : null,
    };
  };

  const documents = (m: Row): Row[] => [
    { id: m.id, name: 'Pick list', documentType: 'PICKLIST', contentType: 'application/pdf', stepNumber: 4, uri: `/openboxes/picklist/renderPdf/${m.id}`, hidden: true },
    { id: m.shipmentId, name: 'Delivery note', documentType: 'DELIVERY_NOTE', contentType: 'text/html', stepNumber: 5, uri: `/openboxes/deliveryNote/print/${m.id}` },
  ];

  const movement = (m: Row): Row => {
    const status = shipmentStatus(m);
    const shipment = { id: m.shipmentId, shipmentNumber: m.identifier, status };
    const isShipped = m.status === 'ISSUED';
    const list = get('stocklists', m.stocklistId);
    const statusCode = STATUS_CODE[m.status] ?? m.status;
    const type = m.shipmentType;
    return {
      id: m.id, name: movementName(m), description: m.description, statusCode, displayStatus: { name: status, label: status, variant: isShipped ? 'success' : 'primary' }, identifier: m.identifier,
      origin: movementLocation(m.originId, true), destination: movementLocation(m.destinationId, false), order: { id: null, name: null, orderNumber: null },
      hasManageInventory: activities(get('locations', m.originId)!).includes('MANAGE_INVENTORY'), stocklist: { id: list?.id ?? null, name: list?.name ?? null }, replenishmentType: null,
      dateRequested: usDate(m.dateRequested), dateCreated: usDate(m.dateCreated), dateShipped: usDateTime(m.dateShipped), expectedDeliveryDate: usDateTime(m.expectedDeliveryDate), dateDeliveryRequested: null,
      lastUpdated: `${m.dateCreated.slice(0, 10)}T00:00:00Z`, shipmentType: type ? { id: '1', name: type, description: null, displayName: type } : null, currentStatus: status, shipmentStatus: status,
      trackingNumber: m.trackingNumber, driverName: m.driverName, comments: m.comments, currentEvent: null, requestedBy: personOf(m.requestedById), lineItems: linesOf(m.id).map(movementLine),
      lineItemCount: linesOf(m.id).length,
      associations: { requisition: { id: m.id, requestNumber: m.identifier, status: m.status }, shipment, shipments: [shipment], documents: documents(m) },
      approvers: [], isFromOrder: false, isReturn: false, isShipped, isReceived: status === 'RECEIVED', isPartiallyReceived: status === 'PARTIALLY_RECEIVED', isElectronicType: false,
      isPending: status === 'PENDING', shipped: isShipped, received: status === 'RECEIVED', requestType: m.requestType ? { enumType: 'org.pih.warehouse.requisition.RequisitionType', name: m.requestType } : null,
      sourceType: null, picklist: { id: linesOf(m.id).some((l) => l.quantityPicked !== null) ? `${m.id.slice(0, 31)}p` : null },
    };
  };

  /** Rows of GET /api/stockMovements: no lines, and dates that differ between the two directions. */
  const movementRow = (m: Row, direction: 'INBOUND' | 'OUTBOUND'): Row => {
    const full = movement(m);
    const iso = (d: string) => `${d.slice(0, 10)}T00:00:00Z`;
    const common = {
      id: m.id, name: full.name, description: m.description, statusCode: full.statusCode, displayStatus: full.displayStatus, identifier: m.identifier, requestedBy: full.requestedBy,
      lineItemCount: full.lineItemCount, isReturn: false, isPending: full.isPending, shipmentType: full.shipmentType,
    };
    if (direction === 'INBOUND') {
      return {
        ...common, origin: { id: full.origin.id, name: full.origin.name, isDepot: full.origin.isDepot }, destination: { id: full.destination.id }, order: { id: null }, stocklist: null,
        dateCreated: iso(m.dateCreated), dateRequested: iso(m.dateRequested), expectedDeliveryDate: m.expectedDeliveryDate, isReceived: full.isReceived, isPartiallyReceived: full.isPartiallyReceived, currentEvent: null,
      };
    }
    return {
      ...common, statusVariant: 'primary', status: m.status, currentStatus: full.currentStatus, stockMovementType: 'STOCK_MOVEMENT', origin: full.origin, destination: full.destination,
      hasManageInventory: full.hasManageInventory, stocklist: full.stocklist, order: full.order, replenishmentType: null, dateRequested: full.dateRequested, dateCreated: full.dateCreated,
      requestType: m.requestType, sourceType: null, isElectronicType: false, isApprovalRequired: false, approvers: [],
    };
  };

  // -------------------------------------------------------------- receiving

  const partialReceipt = (m: Row): Row => {
    const pending = receiptsOf(m.shipmentId, 'PENDING')[0];
    const origin = get('locations', m.originId)!;
    const destination = get('locations', m.destinationId)!;
    const container = { 'container.id': null, 'container.name': null, 'parentContainer.id': null, 'parentContainer.name': null };
    return {
      receiptId: pending?.id ?? null, receiptStatus: 'PENDING', shipmentId: m.shipmentId, 'shipment.name': movementName(m), 'shipment.shipmentNumber': m.identifier, shipmentStatus: shipmentStatus(m),
      'origin.id': origin.id, 'origin.name': origin.name, 'destination.id': destination.id, 'destination.name': destination.name, dateShipped: usDateTime(m.dateShipped),
      dateDelivered: usDateTime(pending?.dateDelivered ?? new Date().toISOString()), requisition: m.id, orderId: null, description: m.description,
      recipient: personOf(pending?.recipientId ?? ADMIN_USER_ID), isShipmentFromPurchaseOrder: false,
      containers: [
        {
          ...container, 'container.type': null,
          shipmentItems: linesOf(m.id).map((l) => {
            const p = get('products', l.productId)!;
            const lot = get('lots', l.lotId);
            const item = (pending?.items as Row[] | undefined)?.find((i) => i.lineId === l.id);
            const [shipped, got, canceled] = [quantityOf(l), received(l, m.shipmentId), received(l, m.shipmentId, 'quantityCanceled')];
            return {
              receiptItemId: item?.id ?? null, shipmentItemId: l.id, ...container, 'product.id': p.id, 'product.productCode': p.productCode, 'product.name': p.name,
              'product.lotAndExpiryControl': p.lotAndExpiryControl, lotNumber: lot?.lotNumber ?? null, expirationDate: usDate(lot?.expirationDate), 'binLocation.id': null, 'binLocation.name': null,
              'recipient.id': l.recipientId, 'recipient.name': personOf(l.recipientId)?.name ?? null, quantityShipped: shipped, quantityReceived: got, quantityCanceled: canceled,
              quantityReceiving: item?.quantityReceived ?? null, quantityRemaining: Math.max(0, shipped - got - canceled), cancelRemaining: false, comment: item?.comment ?? null, unitOfMeasure: null, packSize: null,
            };
          }),
        },
      ],
    };
  };

  /** A receipt as Receiving v2 renders it. */
  const receiptV2 = (r: Row): Row => {
    const m = where('stockMovements', (x) => x.shipmentId === r.shipmentId)[0];
    return {
      id: r.id, receiptStatus: r.receiptStatus, shipmentId: r.shipmentId, dateDelivered: r.dateDelivered, recipientId: r.recipientId, dateCreated: r.dateCreated, lastUpdated: r.lastUpdated,
      receiptItems: (r.items as Row[]).map((i) => {
        const l = get('movementLines', i.lineId)!;
        const p = get('products', l.productId)!;
        const lot = get('lots', l.lotId);
        return {
          id: i.id, receiptId: r.id, shipmentItemId: l.id, recipient: personSummary(get('persons', r.recipientId)!),
          productLot: { id: lot?.id, product: { id: p.id, productCode: p.productCode, name: p.name }, lotNumber: lot?.lotNumber, expirationDate: lot?.expirationDate },
          binLocation: locationSimple(get('locations', m.destinationId)!), quantityReceived: i.quantityReceived, quantityCanceled: i.quantityCanceled ?? 0, ...(i.comment ? { comment: i.comment } : {}), isSplitItem: false,
        };
      }),
    };
  };

  // -------------------------------------------------------------- the rest

  const stocklistRow = (s: Row): Row => {
    const manager = personOf(s.requestedById)?.name ?? null;
    return {
      id: s.id, name: s.name, origin: get('locations', s.originId)?.name ?? null, destination: get('locations', s.destinationId)?.name ?? null,
      requisitionItemCount: where('stocklistItems', (i) => i.stocklistId === s.id).length, requestedBy: manager, createdBy: manager, updatedBy: manager,
      dateCreated: longDate(s.dateCreated), lastUpdated: longDate(s.dateCreated), isPublished: s.isPublished,
    };
  };
  const stocklist = (s: Row): Row => ({
    'requisition.id': s.id, name: s.name, 'destination.id': s.destinationId, 'destination.name': get('locations', s.destinationId)?.name ?? null, 'origin.id': s.originId,
    'origin.name': get('locations', s.originId)?.name ?? null, 'requestedBy.id': s.requestedById, 'requestedBy.name': personOf(s.requestedById)?.name ?? null,
  });
  const stocklistItem = (i: Row): Row => {
    const s = get('stocklists', i.stocklistId)!;
    const manager = personOf(s.requestedById);
    return {
      'requisitionItem.id': i.id, stocklistId: s.id, name: s.name, 'location.id': s.originId, 'location.name': get('locations', s.originId)?.name ?? null, 'locationGroup.id': null, 'locationGroup.name': null,
      'manager.id': manager?.id ?? null, 'manager.name': manager?.name ?? null, 'manager.email': manager?.email ?? null, uom: get('products', i.productId)?.unitOfMeasure ?? null, maxQuantity: i.maxQuantity,
      replenishmentPeriod: s.replenishmentPeriod ?? null, monthlyDemand: s.replenishmentPeriod ? Math.ceil((i.maxQuantity / s.replenishmentPeriod) * 30) : null,
    };
  };

  const inventoryLevel = (v: Row): Row => ({
    id: v.id, product: { id: v.productId }, inventory: { id: `${v.locationId.slice(0, 31)}i` }, internalLocation: null,
    status: { enumType: 'org.pih.warehouse.inventory.InventoryStatus', name: 'SUPPORTED' }, preferred: false, minQuantity: v.minQuantity, reorderQuantity: v.reorderQuantity, maxQuantity: v.maxQuantity,
    forecastQuantity: null, forecastPeriodDays: 30, expectedLeadTimeDays: null, replenishmentPeriodDays: null, demandTimePeriodDays: null, preferredBinLocation: null, replenishmentLocation: null,
    binLocation: null, abcClass: null, comments: null, dateCreated: '2024-01-15T08:00:00Z', lastUpdated: '2024-01-15T08:00:00Z',
  });

  const orderTotal = (o: Row): number => (o.items as Row[]).reduce((n, i) => n + i.quantity * i.unitPrice, 0);
  const orderSummary = (o: Row): Row => {
    const place = (id: string) => {
      const l = get('locations', id)!;
      return `${l.name} (${get('organizations', l.organizationId)?.code})`;
    };
    const total = `${orderTotal(o).toFixed(2)} USD`;
    const by = personOf(o.orderedById)?.name ?? null;
    return {
      status: o.status, id: o.id, orderNumber: o.orderNumber, name: o.name, paymentTerm: null, origin: place(o.originId), destination: place(o.destinationId), dateOrdered: o.dateOrdered, orderedBy: by, createdBy: by,
      orderItemsCount: o.items.length, orderedOrderItemsCount: o.items.length, shippedItemsCount: 0, receivedItemsCount: 0, invoicedItemsCount: 0, total, totalNormalized: total, shipmentsCount: 0,
    };
  };
  const order = (o: Row): Row => ({
    id: o.id, orderNumber: o.orderNumber, name: o.name, status: { enumType: 'org.pih.warehouse.order.OrderStatus', name: o.status }, origin: location(get('locations', o.originId)!), destination: location(get('locations', o.destinationId)!),
    paymentMethodType: null, orderItems: (o.items as Row[]).map((i) => ({ id: i.id, product: product(get('products', i.productId)!), quantity: i.quantity, shipmentItems: [] })),
  });

  return {
    get, where, locationType, activities, organization, location, locationSimple, person, personSummary, category, product, availableItems, linesOf, quantityOf, received, shipmentStatus, receiptsOf,
    movement, movementLine, movementRow, movementName, documents, partialReceipt, receiptV2, stocklist, stocklistRow, stocklistItem, inventoryLevel, orderTotal, orderSummary, order,
  };
}
