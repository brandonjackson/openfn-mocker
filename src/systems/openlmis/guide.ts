import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the openlmis system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'OpenLMIS',
  docs: 'https://docs.openfn.org/adaptors/packages/openlmis-docs',
  blurb:
    'Logistics management (v3). OAuth2 token via POST /api/oauth/token; reference-data + requisition lists use the Spring Data { content, totalElements, totalPages, … } page envelope. Facilities, orderables (search by code, name, program, trade item or commodity type), programs, manufacturers, trade items, lots (search by product, trade item, code or expiry window; register, update), commodity types (search, parent chain, the trade items that fulfill for one) and requisitions (search, including by their human-readable code, submit, authorize, approve) are served, with orders, proofs of delivery, stock transfers between facilities (find partners, request stock, or send it), stock on hand and stock events, plus the population-based vaccine forecasting of the Bottom-Up Quantification service (population segments, forecasting settings, supply ratios, POST /api/forecasts/prepare).',
  auth: 'OAuth2 (POST /api/oauth/token)',
  examples: [
    { method: 'POST', path: '/api/oauth/token?grant_type=client_credentials', label: 'Get an access token' },
    { method: 'GET', path: '/api/facilities', label: 'Facilities (Spring page envelope)' },
    { method: 'GET', path: '/api/orderables', label: 'Products / orderables' },
    { method: 'GET', path: '/api/requisitions', label: 'Requisitions' },
    {
      method: 'POST',
      path: '/api/requisitions/initiate?program=10845cb9-d365-4aaa-badd-b4fa39c6a26a&facility=a6799d64-d10d-4011-b8c2-0e4d4a3f0001&emergency=false',
      label: 'Initiate a requisition',
    },
    { method: 'GET', path: '/api/facilities/e6799d64-d10d-4011-b8c2-0e4d4a3f0000', label: 'One facility (Bo District Warehouse)' },
    { method: 'GET', path: '/api/orderables/cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', label: 'One orderable, with its program settings' },
    { method: 'GET', path: '/api/programs', label: 'Programs' },
    { method: 'GET', path: '/api/programs/10845cb9-d365-4aaa-badd-b4fa39c6a26a', label: 'One program (EPI)' },
    {
      method: 'PUT',
      path: '/api/programs/418bdc1d-c303-4bd0-b2d3-d8901150a983',
      label: 'Update a program',
      body: JSON.stringify({ name: 'Essential Meds', code: 'PRG001' }, null, 2),
      id: 'put-program',
    },
    { method: 'GET', path: '/api/requisitions/b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0300', label: 'One requisition, with its line items' },
    { method: 'GET', path: '/api/manufacturers', label: 'Manufacturers' },
    { method: 'GET', path: '/api/manufacturers/7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0400', label: 'One manufacturer' },
    {
      method: 'POST',
      path: '/api/manufacturers',
      label: 'Register a manufacturer',
      body: JSON.stringify({ code: 'ABBOTT', name: 'Abbott Diagnostics', countryCode: 'US' }, null, 2),
    },
    {
      method: 'PUT',
      path: '/api/manufacturers/7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0401',
      label: 'Update a manufacturer',
      body: JSON.stringify({ code: 'SDB', name: 'SD Biosensor Inc.', countryCode: 'KR', active: true }, null, 2),
    },
    { method: 'GET', path: '/api/tradeItems', label: 'Trade items (branded products), with their manufacturer' },
    {
      method: 'GET',
      path: '/api/tradeItems?manufacturerId=7c2e5a10-3b9d-4c1e-8f6a-0e4d4a3f0400',
      label: 'Trade items of one manufacturer',
      id: 'trade-items-by-manufacturer',
    },
    {
      method: 'GET',
      path: '/api/orderables?commodityTypeId=9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e01',
      label: 'Orderables that are a given commodity type (Antimalarials)',
      id: 'orderables-by-commodity-type',
    },
    {
      method: 'GET',
      path: '/api/orderables?tradeItemId=8a1b2c3d-4e5f-4a6b-8f6a-0e4d4a3f0d01',
      label: 'Orderables linked to a trade item (SD Biosensor RDT)',
      id: 'orderables-by-trade-item',
    },
    {
      method: 'GET',
      path: '/api/lots?orderableId=cd9e1412-8703-40e1-8b3c-0e4d4a3f0100&expirationDateFrom=2027-06-01',
      label: 'Lots of a product expiring on or after a date',
      id: 'lots-by-orderable',
    },
    {
      method: 'GET',
      path: '/api/lots/ac3d4e5f-6071-4c8d-8f6a-0e4d4a3f0f02',
      label: 'One lot (SD Biosensor RDT batch)',
      id: 'lot',
    },
    {
      method: 'POST',
      path: '/api/lots',
      label: 'Register a new lot of a trade item',
      body: JSON.stringify(
        { lotCode: 'AL2612C', expirationDate: '2027-12-31', manufactureDate: '2026-01-10', tradeItemId: '8a1b2c3d-4e5f-4a6b-8f6a-0e4d4a3f0d00', active: true },
        null,
        2
      ),
      id: 'post-lot',
    },
    {
      method: 'PUT',
      path: '/api/lots/ac3d4e5f-6071-4c8d-8f6a-0e4d4a3f0f00',
      label: 'Deactivate a lot',
      body: JSON.stringify(
        { lotCode: 'AL2601A', expirationDate: '2027-01-31', manufactureDate: '2025-02-01', tradeItemId: '8a1b2c3d-4e5f-4a6b-8f6a-0e4d4a3f0d00', active: false },
        null,
        2
      ),
      id: 'put-lot',
    },
    {
      method: 'GET',
      path: '/api/commodityTypes?classificationSystem=UNSPSC&sort=name,asc',
      label: 'Commodity types in one classification system, by name',
      id: 'commodity-types',
    },
    {
      method: 'GET',
      path: '/api/commodityTypes?parentId=9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e00',
      label: 'Commodity types under a parent category (Anti-infective drugs)',
      id: 'commodity-types-by-parent',
    },
    {
      method: 'GET',
      path: '/api/commodityTypes/9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e01',
      label: 'One commodity type, with its parent (Antimalarials)',
      id: 'commodity-type',
    },
    {
      method: 'GET',
      path: '/api/commodityTypes/9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e01/tradeItems',
      label: 'Trade items that may fulfill for a commodity type',
      id: 'commodity-type-trade-items',
    },
    {
      method: 'PUT',
      path: '/api/commodityTypes',
      label: 'Register a commodity type under a parent',
      body: JSON.stringify(
        {
          name: 'Antimycobacterials',
          classificationSystem: 'UNSPSC',
          classificationId: '51101600',
          parent: {
            id: '9b2c3d4e-5f60-4b7c-8f6a-0e4d4a3f0e00',
            name: 'Anti-infective drugs',
            classificationSystem: 'UNSPSC',
            classificationId: '51100000',
          },
        },
        null,
        2
      ),
      id: 'put-commodity-type',
    },
    {
      method: 'PUT',
      path: '/api/tradeItems',
      label: 'Register a trade item and link its manufacturer by code',
      body: JSON.stringify(
        {
          manufacturer: { code: 'CIPLA' },
          gtin: '04012344',
          classifications: [{ classificationSystem: 'UNSPSC', classificationId: '51101500' }],
        },
        null,
        2
      ),
      id: 'put-trade-item',
    },
    {
      method: 'POST',
      path: '/api/facilities',
      label: 'Create a facility',
      body: JSON.stringify(
        {
          code: 'FAC003',
          name: 'Tikonko CHC',
          geographicZone: { id: '4f9b1f2a-f2b5-4a3a-9b58-0e4d4a3f0201' },
          type: { id: 'ac1d268b-ce10-455f-bf87-9c667da8f061' },
          active: true,
          enabled: true,
          goLiveDate: '2026-11-01',
        },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/api/facilities/a6799d64-d10d-4011-b8c2-0e4d4a3f0001',
      label: 'Update a facility (full replace)',
      body: JSON.stringify(
        {
          id: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',
          code: 'FAC002',
          name: 'Ngelehun Community Health Centre',
          description: 'Community health centre in Badjia chiefdom',
          geographicZone: {
            id: '4f9b1f2a-f2b5-4a3a-9b58-0e4d4a3f0201',
            code: 'BO',
            name: 'Bo',
            level: { id: '5ef1b2a4-6a49-4c1b-8f6a-0e4d4a3f0200', code: 'District', levelNumber: 3 },
          },
          type: { id: 'ac1d268b-ce10-455f-bf87-9c667da8f061', code: 'health_center' },
          active: true,
          enabled: true,
          goLiveDate: '2019-01-01',
          comment: 'Renamed after the 2026 facility register review',
        },
        null,
        2
      ),
      id: 'put-facility',
    },
    {
      method: 'PUT',
      path: '/api/orderables/cd9e1412-8703-40e1-8b3c-0e4d4a3f0101',
      label: 'Update a product price (saves a new orderable version)',
      body: JSON.stringify(
        {
          id: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0101',
          productCode: 'C200',
          fullProductName: 'Malaria RDT',
          description: 'Rapid diagnostic test for malaria, pack of 25',
          netContent: 25,
          packRoundingThreshold: 5,
          roundToZero: true,
          programs: [
            {
              programId: '418bdc1d-c303-4bd0-b2d3-d8901150a983',
              orderableDisplayCategoryId: '15b8ef1f-3c1d-4f0f-9b0e-0e4d4a3f0301',
              active: true,
              fullSupply: true,
              displayOrder: 2,
              dosesPerPatient: 1,
              pricePerPack: 13.75,
            },
          ],
        },
        null,
        2
      ),
      id: 'put-orderable',
    },
    {
      method: 'GET',
      path: '/api/requisitions/search?facility=a6799d64-d10d-4011-b8c2-0e4d4a3f0001&requisitionStatus=AUTHORIZED',
      label: 'Search requisitions by facility and status',
    },
    {
      method: 'GET',
      path: '/api/requisitions/search?code=REQ-FAC002-PRG001-202403-0001',
      label: 'Find a requisition by its code',
      id: 'requisition-by-code',
    },
    { method: 'POST', path: '/api/requisitions/b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0300/submit', label: 'Submit an initiated requisition' },
    { method: 'POST', path: '/api/requisitions/b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0302/authorize', label: 'Authorize a submitted requisition' },
    { method: 'POST', path: '/api/requisitions/b1f3a7c2-5d4e-4f6a-9b58-0e4d4a3f0301/approve', label: 'Approve an authorized requisition' },
    {
      method: 'GET',
      path: '/api/orders?supplyingFacilityId=e6799d64-d10d-4011-b8c2-0e4d4a3f0000&status=SHIPPED',
      label: 'Orders a warehouse has shipped',
    },
    {
      method: 'GET',
      path: '/api/proofsOfDelivery?orderId=5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0800',
      label: 'Proof of delivery for an order',
    },
    { method: 'GET', path: '/api/orders/5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0800', label: 'Fetch one order' },
    {
      method: 'GET',
      path: '/api/transfers/partners?facilityId=a6799d64-d10d-4011-b8c2-0e4d4a3f0001&programId=418bdc1d-c303-4bd0-b2d3-d8901150a983&direction=SEND',
      label: 'Facilities a health centre can send stock to',
      id: 'transfer-partners',
    },
    {
      method: 'POST',
      path: '/api/transfers/requests',
      label: 'Ask another facility for stock (drafts a transfer request)',
      body: JSON.stringify(
        {
          requestingFacility: { id: 'e6799d64-d10d-4011-b8c2-0e4d4a3f0000' },
          supplyingFacility: { id: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001' },
          program: { id: '418bdc1d-c303-4bd0-b2d3-d8901150a983' },
        },
        null,
        2
      ),
      id: 'transfer-request',
    },
    {
      method: 'PUT',
      path: '/api/transfers/requests/5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0801',
      label: 'Set the products on a drafted transfer request',
      body: JSON.stringify(
        { orderLineItems: [{ orderable: { id: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', versionNumber: 1 }, orderedQuantity: 60 }] },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/api/transfers/requests/5d9a4c31-2f6e-4bad-8f6a-0e4d4a3f0801/send',
      label: 'Send a transfer request to the supplying facility',
      body: JSON.stringify(
        { orderLineItems: [{ orderable: { id: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', versionNumber: 1 }, orderedQuantity: 60 }] },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/transfers/send',
      label: 'Send stock to another facility without a request',
      body: JSON.stringify(
        {
          programId: '418bdc1d-c303-4bd0-b2d3-d8901150a983',
          supplyingFacilityId: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',
          receivingFacilityId: 'e6799d64-d10d-4011-b8c2-0e4d4a3f0000',
          notes: 'Surplus before expiry',
          lineItems: [{ orderable: { id: 'cd9e1412-8703-40e1-8b3c-0e4d4a3f0100', versionNumber: 1 }, quantity: 40 }],
        },
        null,
        2
      ),
      id: 'transfer-send',
    },
    { method: 'GET', path: '/api/orders?type=TRANSFER_REQUEST&type=TRANSFER_PUSH', label: 'List stock transfers', id: 'transfers' },
    {
      method: 'GET',
      path: '/api/v2/stockCardSummaries?facilityId=a6799d64-d10d-4011-b8c2-0e4d4a3f0001&programId=418bdc1d-c303-4bd0-b2d3-d8901150a983',
      label: 'Stock on hand at a facility',
    },
    {
      method: 'POST',
      path: '/api/public/stockEvents',
      label: 'Record a stock receipt using codes',
      body: JSON.stringify(
        {
          facility: 'FAC002',
          program: 'PRG001',
          documentNumber: 'WB-2024-0312',
          signature: 'Store Manager',
          items: [{ orderable: 'C100', quantity: 240, occurredDate: '2024-03-12' }],
        },
        null,
        2
      ),
    },
    { method: 'GET', path: '/api/populationSegments', label: 'Population segments (share of a catchment population)' },
    {
      method: 'GET',
      path: '/api/forecastingSettings?programId=10845cb9-d365-4aaa-badd-b4fa39c6a26a',
      label: 'How each vaccine of the EPI program is forecast',
    },
    {
      method: 'GET',
      path: '/api/supplyRatios?vaccineOrderableId=cd9e1412-8703-40e1-8b3c-0e4d4a3f0102',
      label: 'Supplies that go with BCG (syringes per dose)',
    },
    {
      method: 'POST',
      path: '/api/forecasts/prepare',
      label: 'Prepare a draft vaccine forecast for a facility',
      body: JSON.stringify(
        {
          facilityId: 'a6799d64-d10d-4011-b8c2-0e4d4a3f0001',
          programId: '10845cb9-d365-4aaa-badd-b4fa39c6a26a',
          targetYear: 2027,
          catchmentPopulation: 12500,
        },
        null,
        2
      ),
      id: 'prepare-forecast',
    },
    {
      method: 'GET',
      path: '/api/forecasts?programId=10845cb9-d365-4aaa-badd-b4fa39c6a26a&targetYear=2026&status=DRAFT&status=SUBMITTED',
      label: 'Vaccine forecasts for 2026 that are not authorized yet',
      id: 'forecast-search',
    },
    {
      method: 'GET',
      path: '/api/forecasts/forApproval?programId=10845cb9-d365-4aaa-badd-b4fa39c6a26a',
      label: 'Vaccine forecasts waiting for approval',
      id: 'forecast-for-approval',
    },
    { method: 'GET', path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1002', label: 'Read a vaccine forecast with its status history' },
    { method: 'POST', path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1000/submit', label: 'Submit a draft vaccine forecast', id: 'forecast-submit' },
    { method: 'POST', path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1001/authorize', label: 'Authorize a submitted vaccine forecast' },
    { method: 'POST', path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1002/approve', label: 'Approve an authorized vaccine forecast' },
    {
      method: 'POST',
      path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1003/reject',
      label: 'Reject a vaccine forecast with a reason',
      body: JSON.stringify(
        {
          rejectionReasonIds: ['7a3c6e53-4b80-4dcf-8f6a-0e4d4a3f1200'],
          generalComments: 'Catchment population is from the 2015 census; use the 2021 figures.',
        },
        null,
        2
      ),
    },
    { method: 'DELETE', path: '/api/forecasts/5e1a4c31-2f6e-4bad-8f6a-0e4d4a3f1004', label: 'Delete an abandoned draft forecast' },
  ],
};
