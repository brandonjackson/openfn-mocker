import { randomUUID } from 'node:crypto';
import type { DataStore } from '../../store.js';
import { RequestError, type Args, type Root } from './graphql.js';
import { AMC, STORE_ID, USER_ID } from './seed.js';

/**
 * The Open mSupply root fields the mock serves, over the seeded store. Names,
 * arguments, unions and error types follow the server's own schema
 * (openfn-api-specs, `msupply/upstream.json`).
 *
 *  - A refused write is not a GraphQL error: it comes back as data, an
 *    `<Operation>Error { error { description } }` member of the response union.
 *  - Stock moves with the paperwork: a line on an outbound shipment reserves
 *    packs at once, PICKED takes them off the shelf, and an inbound shipment's
 *    lines become batches when it is RECEIVED.
 *  - A filter the mock doesn't implement is refused, never silently ignored.
 */
type Row = Record<string, any>;

const now = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const round = (n: number, places = 2) => Number(n.toFixed(places));

const OUTBOUND = ['NEW', 'ALLOCATED', 'PICKED', 'SHIPPED', 'DELIVERED', 'RECEIVED', 'VERIFIED'];
const INBOUND = ['NEW', 'SHIPPED', 'DELIVERED', 'RECEIVED', 'VERIFIED'];

/** What each error type says, worded as the server words it where the schema does not. */
const ERRORS = {
  OtherPartyNotACustomer: 'Other party name is not a customer',
  OtherPartyNotASupplier: 'Other party name is not a supplier',
  OtherPartyNotVisible: 'Other party name is not visible',
  CannotEditInvoice: 'Cannot edit invoice',
  CannotEditRequisition: 'Cannot edit requisition',
  CannotReverseInvoiceStatus: 'Cannot reverse invoice status',
  CannotDeleteInvoiceWithLines: 'Cannot delete invoice with existing lines',
  NotEnoughStockForReduction: 'Not enough stock for reduction',
  RecordNotFound: 'Record not found',
  RequisitionLineWithItemIdExists: 'Requisition line already exists for this item',
} as const;

const failure = (wrapper: string, type: keyof typeof ERRORS, extra: Row = {}) => ({
  __typename: wrapper,
  error: { __typename: type, description: ERRORS[type], ...extra },
});
const badKey = (wrapper: string, key: string) => ({
  __typename: wrapper,
  error: { __typename: 'ForeignKeyError', description: 'Foreign key error', key },
});

// ---------------------------------------------------------------- filters

type Getter = (r: Row) => unknown;

/** Does `value` satisfy one of Open mSupply's filter inputs (or a bare boolean)? */
function satisfies(value: any, cond: any): boolean {
  if (cond === null || cond === undefined) return true;
  if (typeof cond !== 'object') return value === cond;
  const text = (v: unknown) => String(v ?? '').toLowerCase();
  // Dates and datetimes compare as instants; everything else as given.
  const order = (v: any) => (typeof v === 'string' ? Date.parse(v) : v);
  return Object.entries(cond).every(([op, want]: [string, any]) => {
    if (want === null || want === undefined) return true;
    switch (op) {
      case 'equalTo': return value === want || (value != null && typeof value === 'string' && /^\d{4}-/.test(value) && order(value) === order(want));
      case 'notEqualTo': return value !== want;
      case 'equalAny': return want.includes(value);
      case 'equalAnyOrNull': return value == null || want.includes(value);
      case 'notEqualAll': return !want.includes(value);
      case 'like': return text(value).includes(text(want));
      case 'startsWith': return text(value).startsWith(text(want));
      case 'beforeOrEqualTo': return value != null && order(value) <= order(want);
      case 'afterOrEqualTo': return value != null && order(value) >= order(want);
      default: throw new RequestError(`openfn-mocker: filter operator "${op}" is not supported by this mock`);
    }
  });
}

/** Two fields searched as one ("codeOrName"): either may match. */
const either = (...keys: string[]) => (r: Row, cond: any) => keys.some((k) => satisfies(r[k], cond));

interface Listing {
  /**
   * Filter keys that aren't a plain field of the row. A one-argument function
   * gives the value to test; a two-argument one does the test itself.
   */
  filters?: Record<string, (r: Row, cond: any) => unknown>;
  sorts?: Record<string, Getter>;
}

export function buildResolvers(store: DataStore): { query: Root; mutation: Root } {
  const get = (collection: string, id: unknown): Row | undefined => (id ? store.get(collection, String(id)) : undefined);
  const where = (collection: string, test: (r: Row) => boolean): Row[] => store.list(collection, test);

  /** Filter, sort and page rows into a `<X>Connector`. `totalCount` is the count before paging. */
  const connector = (type: string, rows: Row[], view: (r: Row) => Row, args: Args = {}, opts: Listing = {}) => {
    let out = rows;
    for (const [key, cond] of Object.entries(args.filter ?? {})) {
      if (cond === null || cond === undefined) continue;
      const custom = opts.filters?.[key];
      if (custom && custom.length === 2) out = out.filter((r) => custom(r, cond));
      else if (custom) out = out.filter((r) => satisfies(custom(r, undefined), cond));
      else if (rows.length && !(key in rows[0])) throw new RequestError(`openfn-mocker: filter "${key}" is not supported by this mock`);
      else out = out.filter((r) => satisfies(r[key], cond));
    }
    const sort = [args.sort].flat().filter(Boolean)[0];
    if (sort?.key) {
      const by = opts.sorts?.[sort.key] ?? ((r: Row) => r[sort.key]);
      const sign = sort.desc ? -1 : 1;
      out = [...out].sort((a, b) => {
        const [x, y] = [by(a) as any, by(b) as any];
        if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
        return sign * (typeof x === 'string' ? x.localeCompare(y) : x - y);
      });
    }
    const offset = args.page?.offset ?? 0;
    // The server pages by 100 when the caller names no size.
    return { __typename: type, totalCount: out.length, nodes: out.slice(offset, offset + (args.page?.first ?? 100)).map(view) };
  };

  // -------------------------------------------------------------- views

  const nested = (type: string, rows: () => Row[], view: (r: Row) => Row) => () => connector(type, rows(), view);
  const unitsOnHand = (itemId: string, storeId: string, packs: 'availableNumberOfPacks' | 'totalNumberOfPacks') =>
    where('stockLines', (s) => s.itemId === itemId && s.storeId === storeId).reduce((n, s) => n + s[packs] * s.packSize, 0);

  const itemStats = (itemId: string, storeId: string) => {
    const monthly = storeId === STORE_ID ? AMC[itemId] ?? 0 : 0;
    const available = unitsOnHand(itemId, storeId, 'availableNumberOfPacks');
    const total = unitsOnHand(itemId, storeId, 'totalNumberOfPacks');
    return {
      __typename: 'ItemStatsNode',
      averageMonthlyConsumption: monthly,
      totalConsumption: monthly * 3,
      availableStockOnHand: available,
      stockOnHand: total,
      availableMonthsOfStockOnHand: monthly ? round(available / monthly) : null,
      monthsOfStockOnHand: monthly ? round(total / monthly) : null,
    };
  };

  const itemView = (i: Row): Row => ({
    __typename: 'ItemNode',
    id: i.id, code: i.code, name: i.name, unitName: i.unitName, type: i.type, defaultPackSize: i.defaultPackSize,
    isVaccine: i.isVaccine, doses: i.doses, universalCode: i.universalCode, venCategory: 'NOT_ASSIGNED', strength: null,
    availableStockOnHand: (a: Args) => unitsOnHand(i.id, a.storeId, 'availableNumberOfPacks'),
    stockOnHand: (a: Args) => unitsOnHand(i.id, a.storeId, 'totalNumberOfPacks'),
    stats: (a: Args) => itemStats(i.id, a.storeId),
    availableBatches: (a: Args) =>
      connector('StockLineConnector', where('stockLines', (s) => s.itemId === i.id && s.storeId === a.storeId && s.availableNumberOfPacks > 0), stockLineView),
    masterLists: () => where('masterLists', (m) => m.id === i.masterListId).map(masterListView),
  });

  const locationView = (l: Row): Row => ({
    __typename: 'LocationNode',
    id: l.id, code: l.code, name: l.name, onHold: l.onHold, volume: 0, volumeUsed: 0,
    stock: nested('StockLineConnector', () => where('stockLines', (s) => s.locationId === l.id), (s) => stockLineView(s)),
  });
  const locationOf = (id: unknown) => () => {
    const l = get('locations', id);
    return l ? locationView(l) : null;
  };

  const stockLineView = (s: Row): Row => ({
    __typename: 'StockLineNode',
    id: s.id, itemId: s.itemId, itemName: get('items', s.itemId)?.name ?? '', storeId: s.storeId, batch: s.batch, expiryDate: s.expiryDate,
    packSize: s.packSize, availableNumberOfPacks: s.availableNumberOfPacks, totalNumberOfPacks: s.totalNumberOfPacks,
    costPricePerPack: s.costPricePerPack, sellPricePerPack: s.sellPricePerPack, onHold: s.onHold, note: s.note, barcode: s.barcode,
    supplierName: s.supplierName, locationId: s.locationId, locationName: get('locations', s.locationId)?.name ?? null,
    location: locationOf(s.locationId),
    item: () => itemView(get('items', s.itemId)!),
  });

  const masterListView = (m: Row): Row => ({
    __typename: 'MasterListNode',
    id: m.id, code: m.code, name: m.name, description: m.description, discountPercentage: 0,
    linesCount: where('items', (i) => i.masterListId === m.id).length,
  });

  const storeView = (s: Row): Row => ({
    __typename: 'StoreNode',
    id: s.id, code: s.code, storeName: s.storeName, siteId: s.siteId, isDisabled: false, createdDate: null, logo: null,
    name: () => nameView(get('names', s.nameId)!),
  });

  const nameView = (n: Row): Row => ({
    __typename: 'NameNode',
    id: n.id, code: n.code, name: n.name, type: n.type, isCustomer: n.isCustomer, isSupplier: n.isSupplier, isManufacturer: n.isManufacturer,
    isDonor: n.isDonor, isVisible: true, isSystemName: false, isOnHold: false, phone: n.phone, email: n.email, address1: n.address1, address2: null,
    country: n.country, comment: null, website: null,
    store: () => {
      const s = get('stores', n.storeId);
      return s ? storeView(s) : null;
    },
  });
  const otherParty = (id: unknown) => () => nameView(get('names', id)!);

  const userView = (): Row => ({
    __typename: 'UserNode',
    userId: USER_ID, username: 'admin', email: 'admin@example.org', firstName: 'Mock', lastName: 'Admin', jobTitle: null, phoneNumber: null, language: 'ENGLISH',
    defaultStore: () => userStoreView(get('stores', STORE_ID)!),
    stores: () => connector('UserStoreConnector', store.list('stores'), userStoreView),
  });
  const userStoreView = (s: Row): Row => ({
    __typename: 'UserStoreNode',
    id: s.id, code: s.code, name: s.storeName, nameId: s.nameId, storeMode: 'STORE', isDisabled: false, createdDate: null, homeCurrencyCode: 'SLE',
  });

  const lineTotal = (l: Row) => round((l.sellPricePerPack || l.costPricePerPack || 0) * l.numberOfPacks);
  const pricing = (lines: Row[]) => {
    const tax = (l: Row) => lineTotal(l) * (1 + (l.taxPercentage ?? 0) / 100);
    const sum = (rows: Row[], f: (l: Row) => number) => round(rows.reduce((n, l) => n + f(l), 0));
    const service = lines.filter((l) => l.type === 'SERVICE');
    const stock = lines.filter((l) => l.type !== 'SERVICE');
    return {
      __typename: 'PricingNode',
      totalBeforeTax: sum(lines, lineTotal), totalAfterTax: sum(lines, tax),
      stockTotalBeforeTax: sum(stock, lineTotal), stockTotalAfterTax: sum(stock, tax),
      serviceTotalBeforeTax: sum(service, lineTotal), serviceTotalAfterTax: sum(service, tax),
      taxPercentage: null, foreignCurrencyTotalAfterTax: null, totalVolume: 0,
    };
  };

  const linesOf = (invoiceId: string) => where('invoiceLines', (l) => l.invoiceId === invoiceId);
  const invoiceView = (v: Row): Row => ({
    __typename: 'InvoiceNode',
    id: v.id, invoiceNumber: v.invoiceNumber, type: v.type, status: v.status, otherPartyId: v.otherPartyId, otherPartyName: get('names', v.otherPartyId)?.name ?? '',
    theirReference: v.theirReference, transportReference: v.transportReference, comment: v.comment, colour: v.colour, onHold: v.onHold, isCancellation: false,
    createdDatetime: v.createdDatetime, allocatedDatetime: v.allocatedDatetime, pickedDatetime: v.pickedDatetime, shippedDatetime: v.shippedDatetime,
    deliveredDatetime: v.deliveredDatetime, receivedDatetime: v.receivedDatetime, verifiedDatetime: v.verifiedDatetime,
    otherParty: otherParty(v.otherPartyId),
    store: () => storeView(get('stores', v.storeId) ?? get('stores', STORE_ID)!),
    user: userView,
    lines: nested('InvoiceLineConnector', () => linesOf(v.id), invoiceLineView),
    pricing: () => pricing(linesOf(v.id)),
    requisition: () => {
      const r = get('requisitions', v.requisitionId);
      return r ? requisitionView(r) : null;
    },
  });

  const invoiceLineView = (l: Row): Row => {
    const item = get('items', l.itemId);
    return {
      __typename: 'InvoiceLineNode',
      id: l.id, invoiceId: l.invoiceId, type: l.type, itemId: l.itemId, itemName: item?.name ?? '', itemCode: item?.code ?? '', batch: l.batch, expiryDate: l.expiryDate,
      packSize: l.packSize, numberOfPacks: l.numberOfPacks, costPricePerPack: l.costPricePerPack, sellPricePerPack: l.sellPricePerPack, taxPercentage: l.taxPercentage,
      totalBeforeTax: lineTotal(l), totalAfterTax: round(lineTotal(l) * (1 + (l.taxPercentage ?? 0) / 100)), note: l.note,
      locationId: l.locationId, locationName: get('locations', l.locationId)?.name ?? null, location: locationOf(l.locationId),
      item: () => itemView(item!),
      stockLine: () => {
        const s = get('stockLines', l.stockLineId);
        return s ? stockLineView(s) : null;
      },
    };
  };

  const requisitionView = (r: Row): Row => ({
    __typename: 'RequisitionNode',
    id: r.id, requisitionNumber: r.requisitionNumber, type: r.type, status: r.status, approvalStatus: 'NONE', otherPartyId: r.otherPartyId,
    otherPartyName: get('names', r.otherPartyId)?.name ?? '', theirReference: r.theirReference, comment: r.comment, colour: r.colour,
    maxMonthsOfStock: r.maxMonthsOfStock, minMonthsOfStock: r.minMonthsOfStock, expectedDeliveryDate: r.expectedDeliveryDate, isEmergency: r.isEmergency,
    createdDatetime: r.createdDatetime, sentDatetime: r.sentDatetime, finalisedDatetime: r.finalisedDatetime, orderType: null,
    otherParty: otherParty(r.otherPartyId),
    user: userView,
    lines: nested('RequisitionLineConnector', () => where('requisitionLines', (l) => l.requisitionId === r.id), requisitionLineView),
    shipments: nested('InvoiceConnector', () => where('invoices', (v) => v.requisitionId === r.id), invoiceView),
  });

  /** Order up to the maximum, once stock falls below the minimum (the server's rule for a request requisition). */
  const suggested = (l: Row): number => {
    const r = get('requisitions', l.requisitionId)!;
    const stats = itemStats(l.itemId, r.storeId);
    const months = stats.availableMonthsOfStockOnHand;
    if (months === null || months >= (r.minMonthsOfStock || r.maxMonthsOfStock)) return 0;
    return Math.ceil((r.maxMonthsOfStock - months) * stats.averageMonthlyConsumption);
  };
  const requisitionLineView = (l: Row): Row => {
    const r = get('requisitions', l.requisitionId)!;
    const stats = itemStats(l.itemId, r.storeId);
    return {
      __typename: 'RequisitionLineNode',
      id: l.id, requisitionId: l.requisitionId, requisitionNumber: r.requisitionNumber, itemId: l.itemId, itemName: get('items', l.itemId)?.name ?? '',
      requestedQuantity: l.requestedQuantity, suggestedQuantity: suggested(l), supplyQuantity: 0, approvedQuantity: 0, comment: l.comment,
      averageMonthlyConsumption: stats.averageMonthlyConsumption, availableStockOnHand: stats.availableStockOnHand, initialStockOnHandUnits: stats.stockOnHand,
      item: () => itemView(get('items', l.itemId)!),
      itemStats: () => stats,
    };
  };

  const patientView = (p: Row): Row => ({
    __typename: 'PatientNode',
    id: p.id, code: p.code, code2: p.code2, name: [p.lastName, p.firstName].filter(Boolean).join(', '), firstName: p.firstName, lastName: p.lastName,
    gender: p.gender, dateOfBirth: p.dateOfBirth, phone: p.phone, address1: p.address1, address2: null, country: null, email: null, website: null,
    isDeceased: p.isDeceased, dateOfDeath: p.dateOfDeath, nextOfKinId: null, nextOfKinName: p.nextOfKinName, createdDatetime: p.createdDatetime,
    age: p.dateOfBirth ? Math.floor((Date.now() - Date.parse(p.dateOfBirth)) / 31557600000) : null,
  });

  const sensorView = (s: Row): Row => ({
    __typename: 'SensorNode',
    id: s.id, name: s.name, serial: s.serial, type: s.type, isActive: s.isActive, batteryLevel: s.batteryLevel, logInterval: s.logInterval,
    lastConnectionDatetime: null, breach: where('temperatureBreaches', (b) => b.sensorId === s.id && b.unacknowledged)[0]?.type ?? null, location: locationOf(s.locationId),
  });
  const breachView = (b: Row): Row => ({
    __typename: 'TemperatureBreachNode',
    id: b.id, sensorId: b.sensorId, type: b.type, startDatetime: b.startDatetime, endDatetime: b.endDatetime, durationMilliseconds: b.durationMilliseconds,
    maxOrMinTemperature: b.maxOrMinTemperature, unacknowledged: b.unacknowledged, comment: b.comment,
    sensor: () => sensorView(get('sensors', b.sensorId)!),
    location: locationOf(b.locationId),
  });

  // -------------------------------------------------------------- queries

  const inStore = (collection: string, a: Args) => where(collection, (r) => r.storeId === a.storeId);
  const itemOf = (key: string) => (r: Row) => get('items', r.itemId)?.[key];
  const itemEither = (r: Row, cond: any) => either('code', 'name')(get('items', r.itemId) ?? {}, cond);
  const partyName = (r: Row) => get('names', r.otherPartyId)?.name;

  const query: Root = {
    apiVersion: () => '3.5.0',
    authToken: (a) =>
      a.username && a.password
        ? { __typename: 'AuthToken', token: 'mock-msupply-token', expiryDate: Math.floor(Date.now() / 1000) + 3600, user: userView }
        : { __typename: 'AuthTokenError', error: { __typename: 'InvalidCredentials', description: 'Invalid credentials' } },
    me: userView,
    stores: (a) => connector('StoreConnector', store.list('stores'), storeView, a, { filters: { name: (r) => r.storeName, codeOrName: either('code', 'storeName') }, sorts: { name: (r) => r.storeName } }),
    items: (a) =>
      connector('ItemConnector', store.list('items'), itemView, a, {
        filters: {
          codeOrName: either('code', 'name'),
          masterListId: (r) => r.masterListId,
          hasStockOnHand: (r) => unitsOnHand(r.id, a.storeId, 'totalNumberOfPacks') > 0,
          isVisible: () => true, isActive: () => true, isVisibleOrOnHand: () => true, isActiveOrOnHand: () => true,
          minMonthsOfStock: (r, cond) => (itemStats(r.id, a.storeId).availableMonthsOfStockOnHand ?? Infinity) >= cond,
          maxMonthsOfStock: (r, cond) => (itemStats(r.id, a.storeId).availableMonthsOfStockOnHand ?? Infinity) <= cond,
        },
      }),
    masterLists: (a) => connector('MasterListConnector', store.list('masterLists'), masterListView, a),
    stockLines: (a) =>
      connector('StockLineConnector', inStore('stockLines', a), stockLineView, a, {
        filters: {
          code: itemOf('code'), name: itemOf('name'), itemCodeOrName: itemEither, search: itemEither,
          isAvailable: (r) => r.availableNumberOfPacks > 0, hasPacksInStore: (r) => r.totalNumberOfPacks > 0, isActive: () => true,
          isExpired: (r) => r.expiryDate !== null && Date.parse(r.expiryDate) <= Date.now(),
        },
        sorts: { itemName: itemOf('name'), itemCode: itemOf('code'), numberOfPacks: (r) => r.totalNumberOfPacks, locationCode: (r) => get('locations', r.locationId)?.code },
      }),
    locations: (a) => connector('LocationConnector', store.list('locations'), locationView, a, { filters: { codeOrName: either('code', 'name') } }),
    names: (a) =>
      connector('NameConnector', store.list('names'), nameView, a, {
        filters: { codeOrName: either('code', 'name'), isVisible: () => true, isSystemName: () => false, isStore: (r) => r.storeId !== null, storeCode: (r) => get('stores', r.storeId)?.code },
      }),
    invoices: (a) => {
      const types: string[] | undefined = a.type && [a.type].flat();
      const rows = inStore('invoices', a).filter((v) => !types?.length || types.includes(v.type));
      return connector('InvoiceConnector', rows, invoiceView, a, { filters: { nameId: (r) => r.otherPartyId, otherPartyName: partyName }, sorts: { otherPartyName: partyName } });
    },
    invoice: (a) => {
      const v = get('invoices', a.id);
      return v ? invoiceView(v) : failure('NodeError', 'RecordNotFound');
    },
    invoiceLines: (a) => {
      const invoiceOf = (key: string) => (l: Row) => get('invoices', l.invoiceId)?.[key];
      const rows = where('invoiceLines', (l) => invoiceOf('storeId')(l) === a.storeId);
      return connector('InvoiceLineConnector', rows, invoiceLineView, a, {
        filters: { invoiceType: invoiceOf('type'), invoiceStatus: invoiceOf('status'), requisitionId: invoiceOf('requisitionId'), verifiedDatetime: invoiceOf('verifiedDatetime'), itemCodeOrName: itemEither },
      });
    },
    requisitions: (a) =>
      connector('RequisitionConnector', inStore('requisitions', a), requisitionView, a, { filters: { otherPartyName: partyName }, sorts: { otherPartyName: partyName } }),
    requisition: (a) => {
      const r = get('requisitions', a.id);
      return r ? requisitionView(r) : { __typename: 'RecordNotFound', description: ERRORS.RecordNotFound };
    },
    patients: (a) =>
      connector('PatientConnector', store.list('patients'), patientView, a, {
        filters: {
          name: (r) => `${r.firstName ?? ''} ${r.lastName ?? ''}`, codeOrCode2: either('code', 'code2'), isVisible: () => true,
          identifier: either('code', 'code2'),
        },
      }),
    patient: (a) => {
      const p = get('patients', a.patientId);
      return p ? patientView(p) : null;
    },
    sensors: (a) => connector('SensorConnector', store.list('sensors'), sensorView, a),
    temperatureBreaches: (a) => connector('TemperatureBreachConnector', store.list('temperatureBreaches'), breachView, a),
  };

  // -------------------------------------------------------------- mutations

  /** Copy the fields the caller sent; an absent one keeps its value. */
  const patch = (collection: string, id: string, input: Args, fields: string[], extra: Row = {}): Row =>
    store.update(collection, id, { ...Object.fromEntries(fields.filter((f) => input[f] !== undefined).map((f) => [f, input[f]])), ...extra });

  const nextNumber = (collection: string, key: string, test: (r: Row) => boolean) =>
    Math.max(0, ...where(collection, test).map((r) => r[key] as number)) + 1;

  const newInvoice = (storeId: string, input: Args, type: string): Row => {
    const id = input.id ?? randomUUID();
    const record = {
      id, type, status: 'NEW', storeId, otherPartyId: input.otherPartyId, invoiceNumber: nextNumber('invoices', 'invoiceNumber', (v) => v.type === type && v.storeId === storeId),
      theirReference: input.theirReference ?? null, transportReference: null, comment: input.comment ?? null, colour: input.colour ?? null, onHold: input.onHold ?? false,
      requisitionId: input.requisitionId ?? null, createdDatetime: now(), allocatedDatetime: null, pickedDatetime: null, shippedDatetime: null,
      deliveredDatetime: null, receivedDatetime: null, verifiedDatetime: null,
    };
    return store.create('invoices', id, record);
  };

  /** Datetimes for every status passed through on the way to `to`. */
  const stamp = (order: string[], v: Row, to: string): Row => {
    const at = now();
    return Object.fromEntries(
      order.slice(order.indexOf(v.status) + 1, order.indexOf(to) + 1).map((s) => [`${s.toLowerCase()}Datetime`, at])
    );
  };

  const insertOutboundShipment = (storeId: string, input: Args) => {
    const party = get('names', input.otherPartyId);
    if (!party) return failure('InsertOutboundShipmentError', 'OtherPartyNotVisible');
    if (!party.isCustomer) return failure('InsertOutboundShipmentError', 'OtherPartyNotACustomer');
    return invoiceView(newInvoice(storeId, input, 'OUTBOUND_SHIPMENT'));
  };

  const outbound = (id: unknown) => {
    const v = get('invoices', id);
    return v?.type === 'OUTBOUND_SHIPMENT' ? v : undefined;
  };
  const atLeast = (v: Row, status: string) => OUTBOUND.indexOf(v.status) >= OUTBOUND.indexOf(status);

  const updateOutboundShipment = (input: Args) => {
    const v = outbound(input.id);
    if (!v) return failure('UpdateOutboundShipmentError', 'RecordNotFound');
    let moved: Row = {};
    if (input.status) {
      if (OUTBOUND.indexOf(input.status) < OUTBOUND.indexOf(v.status)) return failure('UpdateOutboundShipmentError', 'CannotReverseInvoiceStatus');
      moved = { status: input.status, ...stamp(OUTBOUND, v, input.status) };
      // Picking takes the reserved packs off the shelf.
      if (!atLeast(v, 'PICKED') && OUTBOUND.indexOf(input.status) >= OUTBOUND.indexOf('PICKED')) {
        for (const l of linesOf(v.id)) {
          const s = get('stockLines', l.stockLineId);
          if (s) store.update('stockLines', s.id, { totalNumberOfPacks: s.totalNumberOfPacks - l.numberOfPacks });
        }
      }
    }
    return invoiceView(patch('invoices', v.id, input, ['theirReference', 'transportReference', 'comment', 'colour', 'onHold'], moved));
  };

  /** Reserve (or, with a negative count, release) packs of a batch. A picked shipment moves the shelf count too. */
  const reserve = (s: Row, packs: number, picked: boolean) =>
    store.update('stockLines', s.id, {
      availableNumberOfPacks: s.availableNumberOfPacks - packs,
      ...(picked ? { totalNumberOfPacks: s.totalNumberOfPacks - packs } : {}),
    });

  const insertOutboundShipmentLine = (input: Args) => {
    const wrapper = 'InsertOutboundShipmentLineError';
    const v = outbound(input.invoiceId);
    if (!v) return badKey(wrapper, 'invoiceId');
    if (atLeast(v, 'SHIPPED')) return failure(wrapper, 'CannotEditInvoice');
    const s = get('stockLines', input.stockLineId);
    if (!s) return badKey(wrapper, 'stockLineId');
    if (input.numberOfPacks > s.availableNumberOfPacks) {
      return failure(wrapper, 'NotEnoughStockForReduction', { batch: () => stockLineView(s), line: null });
    }
    reserve(s, input.numberOfPacks, atLeast(v, 'PICKED'));
    const id = input.id ?? randomUUID();
    return invoiceLineView(
      store.create('invoiceLines', id, {
        id, invoiceId: v.id, type: 'STOCK_OUT', itemId: s.itemId, stockLineId: s.id, batch: s.batch, expiryDate: s.expiryDate, packSize: s.packSize,
        numberOfPacks: input.numberOfPacks, costPricePerPack: s.costPricePerPack, sellPricePerPack: s.sellPricePerPack, taxPercentage: input.taxPercentage ?? null,
        locationId: s.locationId, note: null,
      })
    );
  };

  const updateOutboundShipmentLine = (input: Args) => {
    const wrapper = 'UpdateOutboundShipmentLineError';
    const l = get('invoiceLines', input.id);
    if (!l) return failure(wrapper, 'RecordNotFound');
    const v = outbound(l.invoiceId);
    if (!v || atLeast(v, 'SHIPPED')) return failure(wrapper, 'CannotEditInvoice');
    const packs = input.numberOfPacks ?? l.numberOfPacks;
    const s = get('stockLines', l.stockLineId);
    if (s) {
      if (packs - l.numberOfPacks > s.availableNumberOfPacks) return failure(wrapper, 'NotEnoughStockForReduction', { batch: () => stockLineView(s), line: null });
      reserve(s, packs - l.numberOfPacks, atLeast(v, 'PICKED'));
    }
    return invoiceLineView(store.update('invoiceLines', l.id, { numberOfPacks: packs }));
  };

  const deleteOutboundShipmentLine = (input: Args) => {
    const wrapper = 'DeleteOutboundShipmentLineError';
    const l = get('invoiceLines', input.id);
    if (!l) return failure(wrapper, 'RecordNotFound');
    const v = outbound(l.invoiceId);
    if (!v || atLeast(v, 'SHIPPED')) return failure(wrapper, 'CannotEditInvoice');
    const s = get('stockLines', l.stockLineId);
    if (s) reserve(s, -l.numberOfPacks, atLeast(v, 'PICKED'));
    store.destroy('invoiceLines', l.id);
    return { __typename: 'DeleteResponse', id: l.id };
  };

  const deleteOutboundShipment = (id: string) => {
    const wrapper = 'DeleteOutboundShipmentError';
    const v = outbound(id);
    if (!v) return failure(wrapper, 'RecordNotFound');
    if (atLeast(v, 'SHIPPED')) return failure(wrapper, 'CannotEditInvoice');
    if (linesOf(id).length) return failure(wrapper, 'CannotDeleteInvoiceWithLines', { lines: nested('InvoiceLineConnector', () => linesOf(id), invoiceLineView) });
    store.destroy('invoices', id);
    return { __typename: 'DeleteResponse', id };
  };

  /** Each group runs in the server's order; a group the caller didn't send answers null. */
  const batchOutboundShipment = (storeId: string, input: Args) => {
    const run = (group: any[] | null | undefined, fn: (entry: any) => unknown) =>
      group ? group.map((e) => ({ id: typeof e === 'string' ? e : e.id, response: fn(e) })) : null;
    const known = [
      'insertOutboundShipments', 'insertOutboundShipmentLines', 'updateOutboundShipmentLines', 'deleteOutboundShipmentLines',
      'updateOutboundShipments', 'deleteOutboundShipments', 'continueOnError',
    ];
    const other = Object.keys(input).find((k) => input[k]?.length && !known.includes(k));
    if (other) throw new RequestError(`openfn-mocker: batchOutboundShipment "${other}" is not supported by this mock`);
    return {
      __typename: 'BatchOutboundShipmentResponse',
      insertOutboundShipments: run(input.insertOutboundShipments, (e) => insertOutboundShipment(storeId, e)),
      insertOutboundShipmentLines: run(input.insertOutboundShipmentLines, insertOutboundShipmentLine),
      updateOutboundShipmentLines: run(input.updateOutboundShipmentLines, updateOutboundShipmentLine),
      deleteOutboundShipmentLines: run(input.deleteOutboundShipmentLines, deleteOutboundShipmentLine),
      insertOutboundShipmentServiceLines: null,
      updateOutboundShipmentServiceLines: null,
      deleteOutboundShipmentServiceLines: null,
      insertOutboundShipmentUnallocatedLines: null,
      updateOutboundShipmentUnallocatedLines: null,
      deleteOutboundShipmentUnallocatedLines: null,
      allocateOutboundShipmentUnallocatedLines: null,
      updateOutboundShipments: run(input.updateOutboundShipments, updateOutboundShipment),
      deleteOutboundShipments: run(input.deleteOutboundShipments, deleteOutboundShipment),
    };
  };

  const supplier = (wrapper: string, id: unknown) => {
    const party = get('names', id);
    if (!party) return failure(wrapper, 'OtherPartyNotVisible');
    return party.isSupplier ? undefined : failure(wrapper, 'OtherPartyNotASupplier');
  };

  const PATIENT_FIELDS = ['code', 'code2', 'firstName', 'lastName', 'gender', 'dateOfBirth', 'address1', 'phone', 'isDeceased', 'dateOfDeath', 'nextOfKinName'];

  const mutation: Root = {
    insertOutboundShipment: (a) => insertOutboundShipment(a.storeId, a.input),
    updateOutboundShipment: (a) => updateOutboundShipment(a.input),
    deleteOutboundShipment: (a) => deleteOutboundShipment(a.id),
    insertOutboundShipmentLine: (a) => insertOutboundShipmentLine(a.input),
    updateOutboundShipmentLine: (a) => updateOutboundShipmentLine(a.input),
    deleteOutboundShipmentLine: (a) => deleteOutboundShipmentLine(a.input),
    batchOutboundShipment: (a) => batchOutboundShipment(a.storeId, a.input ?? {}),

    insertInboundShipment: (a) => supplier('InsertInboundShipmentError', a.input.otherPartyId) ?? invoiceView(newInvoice(a.storeId, a.input, 'INBOUND_SHIPMENT')),
    insertInboundShipmentLine: (a) => {
      const wrapper = 'InsertInboundShipmentLineError';
      const { input } = a;
      const v = get('invoices', input.invoiceId);
      if (v?.type !== 'INBOUND_SHIPMENT') return badKey(wrapper, 'invoiceId');
      if (!get('items', input.itemId)) return badKey(wrapper, 'itemId');
      if (v.status === 'RECEIVED' || v.status === 'VERIFIED') return failure(wrapper, 'CannotEditInvoice');
      return invoiceLineView(
        store.create('invoiceLines', input.id, {
          id: input.id, invoiceId: v.id, type: 'STOCK_IN', itemId: input.itemId, packSize: input.packSize, numberOfPacks: input.numberOfPacks, batch: input.batch ?? null,
          expiryDate: input.expiryDate ?? null, costPricePerPack: input.costPricePerPack, sellPricePerPack: input.sellPricePerPack, taxPercentage: input.taxPercentage ?? null,
          stockLineId: null, locationId: input.location?.value ?? null, note: input.note ?? null,
        })
      );
    },
    updateInboundShipment: (a) => {
      const wrapper = 'UpdateInboundShipmentError';
      const { input } = a;
      const v = get('invoices', input.id);
      if (v?.type !== 'INBOUND_SHIPMENT') return failure(wrapper, 'RecordNotFound');
      if (v.status === 'VERIFIED') return failure(wrapper, 'CannotEditInvoice');
      if (input.otherPartyId) {
        const refused = supplier(wrapper, input.otherPartyId);
        if (refused) return refused;
      }
      let moved: Row = {};
      if (input.status) {
        const [from, to] = [INBOUND.indexOf(v.status), INBOUND.indexOf(input.status)];
        if (to < from) return failure(wrapper, 'CannotReverseInvoiceStatus');
        moved = { status: input.status, ...stamp(INBOUND, v, input.status) };
        // Receiving puts each line on the shelf as a batch.
        const received = INBOUND.indexOf('RECEIVED');
        if (from < received && to >= received) {
          for (const l of linesOf(v.id)) {
            const id = randomUUID();
            store.create('stockLines', id, {
              id, itemId: l.itemId, storeId: v.storeId, batch: l.batch, expiryDate: l.expiryDate, packSize: l.packSize, availableNumberOfPacks: l.numberOfPacks,
              totalNumberOfPacks: l.numberOfPacks, costPricePerPack: l.costPricePerPack, sellPricePerPack: l.sellPricePerPack, onHold: false, note: l.note,
              locationId: l.locationId, supplierName: get('names', v.otherPartyId)?.name ?? null, barcode: null,
            });
            store.update('invoiceLines', l.id, { stockLineId: id });
          }
        }
      }
      return invoiceView(patch('invoices', v.id, input, ['otherPartyId', 'theirReference', 'comment', 'colour', 'onHold'], moved));
    },

    insertRequestRequisition: (a) => {
      const { input } = a;
      const refused = supplier('InsertRequestRequisitionError', input.otherPartyId);
      if (refused) return refused;
      const record = store.create('requisitions', input.id, {
        id: input.id, type: 'REQUEST', status: 'DRAFT', storeId: a.storeId, otherPartyId: input.otherPartyId,
        requisitionNumber: nextNumber('requisitions', 'requisitionNumber', (r) => r.type === 'REQUEST' && r.storeId === a.storeId),
        theirReference: input.theirReference ?? null, comment: input.comment ?? null, colour: input.colour ?? null, isEmergency: false,
        maxMonthsOfStock: input.maxMonthsOfStock ?? 0, minMonthsOfStock: input.minMonthsOfStock, expectedDeliveryDate: input.expectedDeliveryDate ?? null,
        createdDatetime: now(), sentDatetime: null, finalisedDatetime: null,
      });
      return requisitionView(record);
    },
    insertRequestRequisitionLine: (a) => {
      const wrapper = 'InsertRequestRequisitionLineError';
      const { input } = a;
      const r = get('requisitions', input.requisitionId);
      if (r?.type !== 'REQUEST') return badKey(wrapper, 'requisitionId');
      if (!get('items', input.itemId)) return badKey(wrapper, 'itemId');
      if (r.status !== 'DRAFT') return failure(wrapper, 'CannotEditRequisition');
      if (where('requisitionLines', (l) => l.requisitionId === r.id && l.itemId === input.itemId).length) return failure(wrapper, 'RequisitionLineWithItemIdExists');
      return requisitionLineView(
        store.create('requisitionLines', input.id, { id: input.id, requisitionId: r.id, itemId: input.itemId, requestedQuantity: 0, comment: null })
      );
    },
    updateRequestRequisitionLine: (a) => {
      const wrapper = 'UpdateRequestRequisitionLineError';
      const l = get('requisitionLines', a.input.id);
      if (!l) return failure(wrapper, 'RecordNotFound');
      if (get('requisitions', l.requisitionId)!.status !== 'DRAFT') return failure(wrapper, 'CannotEditRequisition');
      return requisitionLineView(patch('requisitionLines', l.id, a.input, ['requestedQuantity', 'comment']));
    },
    updateRequestRequisition: (a) => {
      const wrapper = 'UpdateRequestRequisitionError';
      const { input } = a;
      const r = get('requisitions', input.id);
      if (r?.type !== 'REQUEST') return failure(wrapper, 'RecordNotFound');
      if (r.status !== 'DRAFT') return failure(wrapper, 'CannotEditRequisition');
      const refused = input.otherPartyId ? supplier(wrapper, input.otherPartyId) : undefined;
      if (refused) return refused;
      return requisitionView(
        patch(
          'requisitions', r.id, input, ['otherPartyId', 'theirReference', 'comment', 'colour', 'maxMonthsOfStock', 'minMonthsOfStock', 'expectedDeliveryDate'],
          input.status ? { status: input.status, sentDatetime: now() } : {}
        )
      );
    },

    insertPatient: (a) => {
      const { input } = a;
      if (get('patients', input.id)) throw new RequestError('Bad user input');
      const blank = Object.fromEntries(PATIENT_FIELDS.map((f) => [f, f === 'isDeceased' ? false : null]));
      store.create('patients', input.id, { id: input.id, ...blank, createdDatetime: now() });
      return patientView(patch('patients', input.id, input, PATIENT_FIELDS));
    },
    updatePatient: (a) => {
      if (!get('patients', a.input.id)) throw new RequestError('Bad user input');
      return patientView(patch('patients', a.input.id, a.input, PATIENT_FIELDS));
    },
  };

  return { query, mutation };
}
