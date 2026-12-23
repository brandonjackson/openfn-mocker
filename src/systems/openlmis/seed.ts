import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenLMIS seed (logistics-management Digital Public Good). Seeds programs,
 * facilities, orderables (products) and a requisition — the OpenLMIS v3
 * reference-data + requisition resources the openlmis adaptor reads and writes.
 * OpenLMIS ids are uuids and paginated endpoints use the Spring Data
 * `{ content, totalElements, ... }` page envelope.
 *
 * Record shapes follow the vendor's own RAML/JSON-Schema definitions (the
 * referencedata service's `facility.json`, `geographicZone.json`,
 * `geographicLevel.json` and `orderable.json`), so the required properties are
 * all present: a Facility carries `type`, `active`, `enabled` and a
 * `geographicZone` with `code` + `level`; an Orderable carries `productCode`,
 * `netContent`, `packRoundingThreshold` and `roundToZero`.
 */

export const IDS = {
  programEpi: '10845cb9-d365-4aaa-badd-b4fa39c6a26a',
  programEssMeds: '418bdc1d-c303-4bd0-b2d3-d8901150a983',
  facilityBo: 'e6799d64-d10d-4011-b8c2-0e4d4a3f0000',
  facilityNgelehun: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',
  orderableAct: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0100',
  orderableRdt: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0101',
  facilityTypeWarehouse: 'ac1d268b-ce10-455f-bf87-9c667da8f060',
  facilityTypeHealthCenter: 'ac1d268b-ce10-455f-bf87-9c667da8f061',
  facilityOperatorMoh: '9456c3e9-c4a6-4a28-9e08-47ceb16a4121',
  geoLevelDistrict: '5ef1b2a4-6a49-4c1b-8f6a-0e4d4a3f0200',
  geoZoneBo: '4f9b1f2a-f2b5-4a3a-9b58-0e4d4a3f0201',
  requisitionEpi: 'b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0300',
  manufacturerCipla: '7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0400',
  manufacturerSdBiosensor: '7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0401',
  tradeItemCiplaAct: '8a1b2c3d-4e5f-4a6b-8f6a-0e4d4a3f0d00',
  tradeItemSdbRdt: '8a1b2c3d-4e5f-4a6b-8f6a-0e4d4a3f0d01',
  commodityTypeAntiInfectives: '9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e00',
  commodityTypeAntimalarials: '9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e01',
  commodityTypeRdtKits: '9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e02',
  lotCiplaAct2601: 'ac3d4e5f-6071-4c8d-8f6a-0e4d4a3f0f00',
  lotCiplaAct2607: 'ac3d4e5f-6071-4c8d-8f6a-0e4d4a3f0f01',
  lotSdbRdt2603: 'ac3d4e5f-6071-4c8d-8f6a-0e4d4a3f0f02',
  orderableBcg: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0102',
  orderableBcgSyringe: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0103',
  segmentSurvivingInfants: '2a6d1f0e-9c3b-4e7a-8f6a-0e4d4a3f0500',
  segmentPregnantWomen: '2a6d1f0e-9c3b-4e7a-8f6a-0e4d4a3f0501',
  forecastingSettingBcg: '3b7e2a1f-0d4c-4f8b-8f6a-0e4d4a3f0600',
  forecastDraft: '5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1000',
  forecastSubmitted: '5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1001',
  forecastAuthorized: '5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1002',
  forecastRejectable: '5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1003',
  forecastDisposable: '5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1004',
  supervisoryNodeBo: '6f2b5d42-3a7f-4cbe-8f6a-0e4d4a3f1100',
  rejectionReasonPopulation: '7a3c6e53-4b80-4dcf-8f6a-0e4d4a3f1200',
  supplyRatioBcgSyringe: '4c8f3b20-1e5d-4a9c-8f6a-0e4d4a3f0700',
  requisitionEssMedsAuthorized: 'b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0301',
  requisitionEssMedsSubmitted: 'b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0302',
  orderEssMeds: '5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0800',
  shipmentEssMeds: '6eab5d42-3a7f-4cbe-8f6a-0e4d4a3f0900',
  transferRequestAct: '5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0801',
  podEssMeds: '7fbc6e53-4b80-4dcf-8f6a-0e4d4a3f0a00',
  stockCardAct: '80cd7f64-5c91-4ed0-8f6a-0e4d4a3f0b00',
  stockCardRdt: '80cd7f64-5c91-4ed0-8f6a-0e4d4a3f0b01',
  userStoreManager: '91de8075-6da2-4fe1-8f6a-0e4d4a3f0c00',
};

/** The district Bo sits in — the vendor schema requires `code` and `level`. */
const geographicZoneBo = {
  id: IDS.geoZoneBo,
  code: 'BO',
  name: 'Bo',
  level: {
    id: IDS.geoLevelDistrict,
    code: 'District',
    name: 'District',
    levelNumber: 3,
  },
  catchmentPopulation: 574201,
  latitude: 7.9647,
  longitude: -11.7383,
};

/** A facility's supported program, as the referencedata service returns it. */
function supportedProgram(program: { id: string; code: string; name: string }) {
  return {
    id: program.id,
    code: program.code,
    name: program.name,
    programActive: true,
    periodsSkippable: false,
    showNonFullSupplyTab: true,
    supportActive: true,
    supportLocallyFulfilled: false,
    supportStartDate: '2019-01-01',
  };
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const programs = [
    {
      id: IDS.programEpi,
      code: 'PRG002',
      name: 'EPI',
      description: 'Expanded Programme on Immunization',
      active: true,
      periodsSkippable: false,
      showNonFullSupplyTab: false,
      enableDatePhysicalStockCountCompleted: true,
    },
    {
      id: IDS.programEssMeds,
      code: 'PRG001',
      name: 'Essential Meds',
      description: 'Essential medicines programme',
      active: true,
      periodsSkippable: true,
      showNonFullSupplyTab: true,
      enableDatePhysicalStockCountCompleted: true,
    },
  ];
  for (const p of programs) store.create('programs', p.id, p);

  const facilityOperator = {
    id: IDS.facilityOperatorMoh,
    code: 'moh',
    name: 'Ministry of Health',
    description: 'Public sector facilities operated by the Ministry of Health',
    displayOrder: 1,
  };

  const facilities = [
    {
      id: IDS.facilityBo,
      code: 'FAC001',
      name: 'Bo District Medical Store',
      description: 'District warehouse supplying health facilities across Bo',
      geographicZone: geographicZoneBo,
      type: {
        id: IDS.facilityTypeWarehouse,
        code: 'warehouse',
        name: 'Warehouse',
        description: 'Storage and distribution point',
        displayOrder: 1,
        active: true,
      },
      operator: facilityOperator,
      active: true,
      goLiveDate: '2019-01-01',
      comment: 'Seeded reference-data facility',
      enabled: true,
      openLmisAccessible: true,
      supportedPrograms: programs.map(supportedProgram),
    },
    {
      id: IDS.facilityNgelehun,
      code: 'FAC002',
      name: 'Ngelehun CHC',
      description: 'Community health centre in Badjia chiefdom',
      geographicZone: geographicZoneBo,
      type: {
        id: IDS.facilityTypeHealthCenter,
        code: 'health_center',
        name: 'Health Center',
        description: 'Service delivery point',
        displayOrder: 2,
        active: true,
      },
      operator: facilityOperator,
      active: true,
      goLiveDate: '2019-01-01',
      comment: 'Seeded reference-data facility',
      enabled: true,
      openLmisAccessible: true,
      supportedPrograms: programs.map(supportedProgram),
    },
  ];
  for (const f of facilities) store.create('facilities', f.id, f);

  const orderables = [
    {
      id: IDS.orderableAct,
      productCode: 'C100',
      fullProductName: 'Artemether/Lumefantrine 20/120mg',
      description: 'Artemisinin-based combination therapy, 24-tablet blister',
      netContent: 1,
      packRoundingThreshold: 1,
      roundToZero: false,
      programs: [
        {
          programId: IDS.programEssMeds,
          orderableDisplayCategoryId: '15b8ef1f-3c1d-4f0f-9b0e-0e4d4a3f0300',
          orderableCategoryDisplayName: 'Antimalarials',
          orderableCategoryDisplayOrder: 1,
          dosesPerPatient: 24,
          active: true,
          fullSupply: true,
          displayOrder: 1,
          pricePerPack: 5.2,
        },
      ],
      identifiers: { tradeItem: IDS.tradeItemCiplaAct, commodityType: IDS.commodityTypeAntimalarials },
      extraData: {},
      meta: { versionNumber: 1, lastUpdated: '2024-01-15T09:00:00Z' },
    },
    {
      id: IDS.orderableRdt,
      productCode: 'C200',
      fullProductName: 'Malaria RDT',
      description: 'Rapid diagnostic test for malaria, pack of 25',
      netContent: 25,
      packRoundingThreshold: 5,
      roundToZero: true,
      programs: [
        {
          programId: IDS.programEssMeds,
          orderableDisplayCategoryId: '15b8ef1f-3c1d-4f0f-9b0e-0e4d4a3f0301',
          orderableCategoryDisplayName: 'Diagnostics',
          orderableCategoryDisplayOrder: 2,
          dosesPerPatient: 1,
          active: true,
          fullSupply: true,
          displayOrder: 2,
          pricePerPack: 12.5,
        },
      ],
      identifiers: { tradeItem: IDS.tradeItemSdbRdt, commodityType: IDS.commodityTypeRdtKits },
      extraData: {},
      meta: { versionNumber: 1, lastUpdated: '2024-01-15T09:00:00Z' },
    },
    {
      id: IDS.orderableBcg,
      productCode: 'V100',
      fullProductName: 'BCG vaccine, 20-dose vial',
      description: 'Bacillus Calmette-Guerin vaccine, freeze-dried, with diluent',
      netContent: 20,
      packRoundingThreshold: 5,
      roundToZero: false,
      programs: [
        {
          programId: IDS.programEpi,
          orderableDisplayCategoryId: '15b8ef1f-3c1d-4f0f-9b0e-0e4d4a3f0302',
          orderableCategoryDisplayName: 'Vaccines',
          orderableCategoryDisplayOrder: 1,
          dosesPerPatient: 1,
          active: true,
          fullSupply: true,
          displayOrder: 1,
          pricePerPack: 3.4,
        },
      ],
      identifiers: {},
      extraData: {},
      meta: { versionNumber: 1, lastUpdated: '2024-01-15T09:00:00Z' },
    },
    {
      id: IDS.orderableBcgSyringe,
      productCode: 'V200',
      fullProductName: 'BCG syringe 0.05ml, auto-disable',
      description: 'Auto-disable syringe for intradermal BCG, box of 100',
      netContent: 100,
      packRoundingThreshold: 50,
      roundToZero: false,
      programs: [
        {
          programId: IDS.programEpi,
          orderableDisplayCategoryId: '15b8ef1f-3c1d-4f0f-9b0e-0e4d4a3f0303',
          orderableCategoryDisplayName: 'Injection supplies',
          orderableCategoryDisplayOrder: 2,
          dosesPerPatient: 1,
          active: true,
          fullSupply: true,
          displayOrder: 2,
          pricePerPack: 6.0,
        },
      ],
      identifiers: {},
      extraData: {},
      meta: { versionNumber: 1, lastUpdated: '2024-01-15T09:00:00Z' },
    },
  ];
  for (const o of orderables) store.create('orderables', o.id, o);

  // Population-based forecasting (the Bottom-Up Quantification service's
  // `populationSegment.json`, `forecastingSetting.json` and `supplyRatio.json`):
  // which share of a catchment population a vaccine targets, how it is forecast
  // in a program, and the supplies each dose pulls along.
  const populationSegments = [
    {
      id: IDS.segmentSurvivingInfants,
      code: 'SURVIVING_INFANTS',
      name: 'Surviving infants',
      description: 'Children under one year of age',
      populationPercentage: 3.5,
    },
    {
      id: IDS.segmentPregnantWomen,
      code: 'PREGNANT_WOMEN',
      name: 'Pregnant women',
      description: null,
      populationPercentage: 4.4,
    },
  ];
  for (const s of populationSegments) store.create('populationSegments', s.id, s);

  store.create('forecastingSettings', IDS.forecastingSettingBcg, {
    id: IDS.forecastingSettingBcg,
    programId: IDS.programEpi,
    orderableId: IDS.orderableBcg,
    populationSegmentId: IDS.segmentSurvivingInfants,
    dosesPerTarget: 1,
    coveragePercentage: 90,
    wastagePercentage: 50,
    bufferMonths: 3,
  });

  store.create('supplyRatios', IDS.supplyRatioBcgSyringe, {
    id: IDS.supplyRatioBcgSyringe,
    vaccineOrderableId: IDS.orderableBcg,
    supplyOrderableId: IDS.orderableBcgSyringe,
    type: 'DOSE',
    ratio: 1.1,
  });

  // Vaccine forecasts (BUQ `forecast.json`), one per facility, program and
  // year, each waiting at a different step of the workflow.
  const forecastRow = (
    id: string,
    facilityId: string,
    targetYear: number,
    catchmentPopulation: number,
    amounts: { targetPopulation: number; annualDemand: number; bufferStock: number; syringes: number },
    steps: string[]
  ) => {
    const { syringes, ...vaccine } = amounts;
    const status = steps[steps.length - 1];
    const day = (i: number) => `${targetYear - 1}-09-0${i + 1}T08:00:00.000Z`;
    store.create('forecasts', id, {
      id,
      facilityId,
      programId: IDS.programEpi,
      targetYear,
      status,
      catchmentPopulation,
      supervisoryNodeId: status === 'AUTHORIZED' ? IDS.supervisoryNodeBo : null,
      createdDate: day(0),
      modifiedDate: day(steps.length - 1),
      lineItems: [
        {
          id: id.replace(/^.{8}/, 'aaaaaaa1'),
          orderableId: IDS.orderableBcg,
          type: 'VACCINE',
          populationSegmentId: IDS.segmentSurvivingInfants,
          dosesPerTarget: 1,
          coveragePercentage: 90,
          wastagePercentage: 50,
          bufferMonths: 3,
          ...vaccine,
          forecastedAmount: vaccine.annualDemand + vaccine.bufferStock,
        },
        { id: id.replace(/^.{8}/, 'aaaaaaa2'), orderableId: IDS.orderableBcgSyringe, type: 'SUPPLY', forecastedAmount: syringes },
      ],
      statusChanges: steps.map((s, i) => ({
        id: id.replace(/^.{8}/, `bbbbbbb${i}`),
        status: s,
        authorId: IDS.userStoreManager,
        occurredDate: day(i),
      })),
    });
  };
  const small = { targetPopulation: 420, annualDemand: 756, bufferStock: 189, syringes: 1040 };
  const large = { targetPopulation: 20097, annualDemand: 36175, bufferStock: 9044, syringes: 49741 };
  forecastRow(IDS.forecastDraft, IDS.facilityNgelehun, 2026, 12000, small, ['DRAFT']);
  forecastRow(IDS.forecastSubmitted, IDS.facilityBo, 2026, 574201, large, ['DRAFT', 'SUBMITTED']);
  forecastRow(IDS.forecastAuthorized, IDS.facilityNgelehun, 2025, 12000, small, ['DRAFT', 'SUBMITTED', 'AUTHORIZED']);
  forecastRow(IDS.forecastRejectable, IDS.facilityBo, 2025, 574201, large, ['DRAFT', 'SUBMITTED', 'AUTHORIZED']);
  forecastRow(IDS.forecastDisposable, IDS.facilityBo, 2024, 574201, large, ['DRAFT']);

  // Manufacturers (referencedata `manufacturer.json`: code, name and
  // countryCode are required; the rest are nullable).
  const manufacturers = [
    {
      id: IDS.manufacturerCipla,
      code: 'CIPLA',
      name: 'Cipla Ltd',
      countryCode: 'IN',
      active: true,
      address: 'Cipla House, Peninsula Business Park, Mumbai',
      email: null,
      extraData: null,
    },
    {
      id: IDS.manufacturerSdBiosensor,
      code: 'SDB',
      name: 'SD Biosensor',
      countryCode: 'KR',
      active: true,
      address: null,
      email: null,
      extraData: null,
    },
  ];
  for (const m of manufacturers) store.create('manufacturers', m.id, m);

  // Trade items (referencedata `tradeItem.json`): the branded products of a
  // manufacturer. `manufacturer` is the link to a registered manufacturer and
  // `manufacturerOfTradeItem` is always that manufacturer's name; GTINs are
  // stored zero-padded to 14 digits.
  const tradeItems = [
    {
      id: IDS.tradeItemCiplaAct,
      manufacturerOfTradeItem: 'Cipla Ltd',
      manufacturer: { id: IDS.manufacturerCipla, code: 'CIPLA', name: 'Cipla Ltd' },
      gtin: '08901117012349',
      classifications: [{ classificationSystem: 'UNSPSC', classificationId: '51101900' }],
    },
    {
      id: IDS.tradeItemSdbRdt,
      manufacturerOfTradeItem: 'SD Biosensor',
      manufacturer: { id: IDS.manufacturerSdBiosensor, code: 'SDB', name: 'SD Biosensor' },
      gtin: '08809651234565',
      classifications: [{ classificationSystem: 'UNSPSC', classificationId: '41116100' }],
    },
  ];
  for (const t of tradeItems) store.create('tradeItems', t.id, t);

  // Commodity types (referencedata `commodityType.json`): the generic product
  // a trade item may fulfill for, in a classification system. `parentId` is
  // the stored link; responses nest the whole parent chain (CommodityTypeDto).
  // A commodity type's trade items are those carrying its classificationId.
  const commodityTypes = [
    {
      id: IDS.commodityTypeAntiInfectives,
      name: 'Anti-infective drugs',
      classificationSystem: 'UNSPSC',
      classificationId: '51100000',
      parentId: null,
    },
    {
      id: IDS.commodityTypeAntimalarials,
      name: 'Antimalarials',
      classificationSystem: 'UNSPSC',
      classificationId: '51101900',
      parentId: IDS.commodityTypeAntiInfectives,
    },
    {
      id: IDS.commodityTypeRdtKits,
      name: 'Rapid diagnostic test kits',
      classificationSystem: 'UNSPSC',
      classificationId: '41116100',
      parentId: null,
    },
  ];
  for (const c of commodityTypes) store.create('commodityTypes', c.id, c);

  // Lots (referencedata `lotDto.json`): batches of a trade item, each with its
  // own expiry. Lot codes are unique per trade item, ignoring case.
  const lots = [
    { id: IDS.lotCiplaAct2601, lotCode: 'AL2601A', expirationDate: '2027-01-31', manufactureDate: '2025-02-01', tradeItemId: IDS.tradeItemCiplaAct, active: true },
    { id: IDS.lotCiplaAct2607, lotCode: 'AL2607B', expirationDate: '2027-07-31', manufactureDate: '2025-08-01', tradeItemId: IDS.tradeItemCiplaAct, active: true },
    { id: IDS.lotSdbRdt2603, lotCode: 'RDT2603', expirationDate: '2027-03-31', manufactureDate: '2025-09-15', tradeItemId: IDS.tradeItemSdbRdt, active: true },
  ];
  for (const l of lots) store.create('lots', l.id, l);

  // A second requisition further along the workflow, so search-by-status and
  // approve have something to act on (INITIATED -> SUBMITTED -> AUTHORIZED -> APPROVED).
  store.create('requisitions', IDS.requisitionEssMedsAuthorized, {
    id: IDS.requisitionEssMedsAuthorized,
    code: 'REQ-FAC002-PRG001-202403-0001',
    status: 'AUTHORIZED',
    emergency: false,
    createdDate: '2024-03-02T08:15:00Z',
    modifiedDate: '2024-03-05T14:40:00Z',
    program: { id: IDS.programEssMeds, name: 'Essential Meds' },
    facility: { id: IDS.facilityNgelehun, name: 'Ngelehun CHC' },
    processingPeriod: { name: 'March 2024', startDate: '2024-03-01', endDate: '2024-03-31' },
    requisitionLineItems: [
      { orderable: { id: IDS.orderableAct }, requestedQuantity: 240, approvedQuantity: null },
      { orderable: { id: IDS.orderableRdt }, requestedQuantity: 100, approvedQuantity: null },
    ],
  });

  // And an emergency one waiting to be authorized.
  store.create('requisitions', IDS.requisitionEssMedsSubmitted, {
    id: IDS.requisitionEssMedsSubmitted,
    code: 'REQ-FAC002-PRG001-202403-0002',
    status: 'SUBMITTED',
    emergency: true,
    createdDate: '2024-03-10T07:30:00Z',
    modifiedDate: '2024-03-10T07:45:00Z',
    program: { id: IDS.programEssMeds, name: 'Essential Meds' },
    facility: { id: IDS.facilityNgelehun, name: 'Ngelehun CHC' },
    processingPeriod: { name: 'March 2024', startDate: '2024-03-01', endDate: '2024-03-31' },
    requisitionLineItems: [{ orderable: { id: IDS.orderableRdt }, requestedQuantity: 150, approvedQuantity: null }],
  });

  // Fulfillment: one order the Bo warehouse ships to Ngelehun, and the proof of
  // delivery of its shipment (fulfillment `orderDto.json` / `proofOfDeliveryDto.json`).
  const basicFacility = (f: { id: string; code: string; name: string }) => ({ id: f.id, code: f.code, name: f.name, active: true, enabled: true });
  const ngelehun = basicFacility(facilities[1]);
  const bo = basicFacility(facilities[0]);
  const orderEssMeds = {
    id: IDS.orderEssMeds,
    externalId: IDS.requisitionEssMedsAuthorized,
    emergency: false,
    facility: ngelehun,
    processingPeriod: {
      id: '516ac930-0d28-49f5-a178-64764e22b236',
      processingSchedule: { id: '9c15bd6e-3f0b-4b03-a4c8-0e4d4a3f0d00', code: 'SCH001', name: 'Monthly' },
      name: 'February 2024',
      description: 'February 2024',
      startDate: '2024-02-01',
      endDate: '2024-02-29',
      durationInMonths: 1,
    },
    createdDate: '2024-03-06T09:00:00Z',
    createdBy: {
      id: IDS.userStoreManager,
      username: 'smanager',
      firstName: 'Aminata',
      lastName: 'Kamara',
      email: 'smanager@example.org',
      verified: true,
      active: true,
    },
    program: {
      id: IDS.programEssMeds,
      code: 'PRG001',
      name: 'Essential Meds',
      active: true,
      periodsSkippable: true,
      showNonFullSupplyTab: true,
    },
    requestingFacility: ngelehun,
    receivingFacility: ngelehun,
    supplyingFacility: bo,
    orderCode: 'ORDER-00000000-0000-0000-0000-000000000007R',
    status: 'SHIPPED',
    type: 'REQUISITION',
    quotedCost: 2498.0,
    lastUpdater: { id: IDS.userStoreManager, href: null },
    lastUpdatedDate: '2024-03-07T11:30:00Z',
  };
  store.create('orders', orderEssMeds.id, orderEssMeds);

  // A transfer request still being drafted: Bo asks Ngelehun for antimalarials.
  // Transfers come from no requisition, so externalId and processingPeriod are null.
  store.create('orders', IDS.transferRequestAct, {
    ...orderEssMeds,
    id: IDS.transferRequestAct,
    externalId: null,
    processingPeriod: null,
    facility: bo,
    requestingFacility: bo,
    receivingFacility: bo,
    supplyingFacility: ngelehun,
    createdDate: '2024-03-11T09:00:00Z',
    orderCode: 'ORDER-00000000-0000-0000-0000-000000000008',
    status: 'CREATING',
    type: 'TRANSFER_REQUEST',
    quotedCost: 0,
    lastUpdatedDate: '2024-03-11T09:00:00Z',
    orderLineItems: [],
  });

  store.create('proofsOfDelivery', IDS.podEssMeds, {
    id: IDS.podEssMeds,
    status: 'INITIATED',
    shipment: { id: IDS.shipmentEssMeds, href: null },
    // Not part of the DTO: which order the shipment fulfils, for the orderId filter.
    orderId: IDS.orderEssMeds,
    lineItems: [
      { id: 'a0ef9186-7eb3-40f2-8f6a-0e4d4a3f0e00', orderable: { id: IDS.orderableAct, href: null, versionNumber: 1 }, quantityAccepted: 240, quantityRejected: 0, useVvm: false },
      { id: 'a0ef9186-7eb3-40f2-8f6a-0e4d4a3f0e01', orderable: { id: IDS.orderableRdt, href: null, versionNumber: 1 }, quantityAccepted: 95, quantityRejected: 5, useVvm: false, notes: 'One pack water-damaged' },
    ],
    deliveredBy: null,
    receivedDate: null,
  });

  // Stock management: one stock card per product at Ngelehun under Essential Meds.
  const stockCards = [
    { id: IDS.stockCardAct, facilityId: IDS.facilityNgelehun, programId: IDS.programEssMeds, orderableId: IDS.orderableAct, stockOnHand: 1240, processedDate: '2024-03-07' },
    { id: IDS.stockCardRdt, facilityId: IDS.facilityNgelehun, programId: IDS.programEssMeds, orderableId: IDS.orderableRdt, stockOnHand: 0, processedDate: '2024-03-07' },
  ];
  for (const c of stockCards) store.create('stockCards', c.id, c);

  const reqId = IDS.requisitionEpi;
  store.create('requisitions', reqId, {
    id: reqId,
    code: 'REQ-FAC002-PRG002-202403-0001',
    status: 'INITIATED',
    emergency: false,
    program: { id: IDS.programEpi, name: 'EPI' },
    facility: { id: IDS.facilityNgelehun, name: 'Ngelehun CHC' },
    processingPeriod: { name: 'March 2024', startDate: '2024-03-01', endDate: '2024-03-31' },
    requisitionLineItems: [
      { orderable: { id: IDS.orderableAct }, requestedQuantity: 500, approvedQuantity: null },
      { orderable: { id: IDS.orderableRdt }, requestedQuantity: 300, approvedQuantity: null },
    ],
  });
}
