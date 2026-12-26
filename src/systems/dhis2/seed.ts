import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';
import { seedMetadata } from './metadata.js';

/**
 * Generate a DHIS2 uid: 11 characters, the first a letter, the remaining ten
 * from [A-Za-z0-9]. Matches the format DHIS2 assigns to every metadata and
 * tracker object.
 */
export function genUid(): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const alnum = letters + '0123456789';
  let uid = letters[Math.floor(Math.random() * letters.length)];
  for (let i = 0; i < 10; i++) uid += alnum[Math.floor(Math.random() * alnum.length)];
  return uid;
}

/**
 * Seed realistic DHIS2 metadata: a 4-level org unit hierarchy (national ->
 * district -> chiefdom -> facility), one program with two stages, data elements
 * (each with a valueType), two tracked entity types, some reported data, and
 * the surrounding metadata in metadata.ts.
 */
export function seed(store: DataStore, _config: SystemConfig): void {
  const now = new Date().toISOString();
  // DHIS2 dates are ISO-8601 instants; `openingDate` is a date-time like every
  // other, not a bare calendar date.
  const epoch = '1970-01-01T00:00:00.000Z';

  // --- Organisation units: national -> district -> chiefdom -> facility ---
  const nationalId = 'ImspTQPwCqd';
  const districtId = 'O6uvpzGd5pu';
  const chiefdomId = 'YuQRtpLP10I';
  const facilityId = 'DiszpKrYNg8';

  store.create('organisationUnits', nationalId, {
    id: nationalId,
    name: 'Sierra Leone',
    shortName: 'Sierra Leone',
    level: 1,
    path: `/${nationalId}`,
    openingDate: epoch,
    // Org units are not aggregated data items; a metadata export carries NONE.
    aggregationType: 'NONE',
    created: now,
    lastUpdated: now,
  });
  store.create('organisationUnits', districtId, {
    id: districtId,
    code: 'OU_264',
    name: 'Bo',
    shortName: 'Bo',
    level: 2,
    path: `/${nationalId}/${districtId}`,
    parent: { id: nationalId },
    openingDate: epoch,
    // Org units are not aggregated data items; a metadata export carries NONE.
    aggregationType: 'NONE',
    created: now,
    lastUpdated: now,
  });
  store.create('organisationUnits', chiefdomId, {
    id: chiefdomId,
    code: 'OU_539',
    name: 'Badjia',
    shortName: 'Badjia',
    level: 3,
    path: `/${nationalId}/${districtId}/${chiefdomId}`,
    parent: { id: districtId },
    openingDate: epoch,
    aggregationType: 'NONE',
    created: now,
    lastUpdated: now,
  });
  store.create('organisationUnits', facilityId, {
    id: facilityId,
    code: 'OU_559',
    name: 'Ngelehun CHC',
    shortName: 'Ngelehun CHC',
    level: 4,
    path: `/${nationalId}/${districtId}/${chiefdomId}/${facilityId}`,
    parent: { id: chiefdomId },
    openingDate: epoch,
    aggregationType: 'NONE',
    geometry: { type: 'Point', coordinates: [-11.4197, 8.1039] },
    created: now,
    lastUpdated: now,
  });

  // --- Data elements (each with a valueType, domainType and aggregationType,
  // the three properties DHIS2 requires on every data element) ---
  const dataElements = [
    { id: 'fbfJHSPpUQD', code: 'DE_359596', name: 'ANC 1st visit', shortName: 'ANC 1st visit', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'cYeuwXTCPkU', code: 'DE_359597', name: 'ANC 2nd visit', shortName: 'ANC 2nd visit', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'qrur9Dvnyt5', name: 'Age in years', shortName: 'Age', valueType: 'INTEGER', domainType: 'TRACKER', aggregationType: 'AVERAGE' },
    { id: 'a3kGcGDCuk6', name: 'MCH Apgar Score', shortName: 'Apgar', valueType: 'INTEGER', domainType: 'TRACKER', aggregationType: 'AVERAGE' },
    { id: 'UXz7xuGCEhU', code: 'DE_2005736', name: 'MCH Weight (g)', shortName: 'Weight (g)', valueType: 'NUMBER', domainType: 'TRACKER', aggregationType: 'AVERAGE' },
    { id: 's46m5MS0hxu', code: 'DE_359706', name: 'BCG doses given', shortName: 'BCG doses given', valueType: 'INTEGER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'pikOziyCXbM', code: 'DE_19', name: 'OPV1 doses given', shortName: 'OPV1 doses given', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'FTRrcoaog83', code: 'DE_1148614', name: 'Accute Flaccid Paralysis (Deaths < 5 yrs)', shortName: 'Accute Flaccid Paral (Deaths < 5 yrs)', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'eY5ehpbEsB7', code: 'DE_1148616', name: 'Cholera (Deaths < 5 yrs)', shortName: 'Cholera (Deaths < 5 yrs)', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'Ix2HsbDMLea', code: 'DE_1148617', name: 'Dysentery (Deaths < 5 yrs)', shortName: 'Dysentery (Deaths < 5 yrs)', valueType: 'NUMBER', domainType: 'AGGREGATE', aggregationType: 'SUM' },
    { id: 'X8zyunlgUfM', name: 'Infant Feeding', shortName: 'Feeding', valueType: 'TEXT', domainType: 'TRACKER', aggregationType: 'NONE' },
  ];
  for (const de of dataElements) {
    store.create('dataElements', de.id, { ...de, created: now, lastUpdated: now });
  }

  // --- One monthly report, and the registration that says it is complete ---
  store.create('dataValueSets', 'pBOMPrpg1QX-202501', {
    dataSet: 'pBOMPrpg1QX',
    period: '202501',
    orgUnit: facilityId,
    dataValues: [
      { dataElement: 'Ix2HsbDMLea', categoryOptionCombo: 'HllvX50cXC0', value: '14', storedBy: 'system', followup: false },
      { dataElement: 'FTRrcoaog83', categoryOptionCombo: 'HllvX50cXC0', value: '12', storedBy: 'system', followup: false },
      { dataElement: 'eY5ehpbEsB7', categoryOptionCombo: 'HllvX50cXC0', value: '16', storedBy: 'system', followup: false },
    ],
  });
  store.create('completeDataSetRegistrations', `pBOMPrpg1QX/202501/${facilityId}`, {
    period: '202501',
    dataSet: 'pBOMPrpg1QX',
    organisationUnit: facilityId,
    attributeOptionCombo: 'HllvX50cXC0',
    date: '2025-02-03',
    storedBy: 'admin',
    completed: true,
  });
  store.create('dataStore', 'facility-sync/last-run', {
    namespace: 'facility-sync',
    key: 'last-run',
    value: { finishedAt: '2026-01-31T02:00:00Z', facilitiesSynced: 1 },
  });

  // A finished asynchronous tracker import, for /api/tracker/jobs/{id}[/report].
  const stats = { created: 1, updated: 0, deleted: 0, ignored: 0, total: 1 };
  store.create('trackerJobs', 'PQK63sMwjQp', {
    id: 'PQK63sMwjQp',
    time: now,
    report: {
      status: 'OK',
      validationReport: { errorReports: [], warningReports: [] },
      stats,
      bundleReport: {
        status: 'OK',
        stats,
        typeReportMap: {
          TRACKED_ENTITY: {
            trackerType: 'TRACKED_ENTITY',
            stats,
            objectReports: [{ trackerType: 'TRACKED_ENTITY', uid: 'PQfMcpmXeFE', index: 0, errorReports: [] }],
          },
        },
      },
    },
  });

  seedMetadata(store, now);

  // --- Program with two stages ---
  const programId = 'IpHINAT79UW';
  store.create('programs', programId, {
    id: programId,
    name: 'Child Programme',
    shortName: 'Child Programme',
    programType: 'WITH_REGISTRATION',
    // A program carries its access and search settings inline; DHIS2 marks all
    // of these required on the resource.
    accessLevel: 'OPEN',
    featureType: 'NONE',
    version: 5,
    expiryDays: 0,
    completeEventsExpiryDays: 0,
    openDaysAfterCoEndDate: 0,
    maxTeiCountToReturn: 0,
    minAttributesRequiredToSearch: 1,
    // Nested metadata comes back as an id-only reference, as DHIS2 returns it
    // when no `fields` are requested.
    trackedEntityType: { id: 'nEenWmSyUEp' },
    created: now,
    lastUpdated: now,
    programStages: [
      { id: 'A03MvHHogjR', name: 'Birth', sortOrder: 1, repeatable: false },
      { id: 'ZzYYXq4fJie', name: 'Baby Postnatal', sortOrder: 2, repeatable: false },
    ],
  });

  // --- Tracked entity types ---
  const trackedEntityType = (id: string, name: string) => ({
    id,
    name,
    featureType: 'NONE',
    maxTeiCountToReturn: 0,
    minAttributesRequiredToSearch: 1,
    created: now,
    lastUpdated: now,
  });
  store.create('trackedEntityTypes', 'nEenWmSyUEp', trackedEntityType('nEenWmSyUEp', 'Person'));
  store.create('trackedEntityTypes', 'MCPQUTHX1Ze', trackedEntityType('MCPQUTHX1Ze', 'Building'));

  // --- Tracker (2.41+, /api/tracker) ---
  // One tracked entity as /api/tracker/trackedEntities/{uid} returns it
  // (TrackerTrackedEntity): attributes inline; enrollments only when `fields`
  // asks for them, so none are stored here.
  store.create('trackedEntities', 'PQfMcpmXeFE', {
    trackedEntity: 'PQfMcpmXeFE',
    trackedEntityType: 'nEenWmSyUEp',
    orgUnit: 'DiszpKrYNg8',
    createdAt: now,
    createdAtClient: now,
    updatedAt: now,
    updatedAtClient: now,
    inactive: false,
    deleted: false,
    potentialDuplicate: false,
    attributes: [
      { attribute: 'w75KJ2mc4zz', displayName: 'First name', valueType: 'TEXT', value: 'Fatmata', createdAt: now, updatedAt: now },
      { attribute: 'zDhUuAYrxNC', displayName: 'Last name', valueType: 'TEXT', value: 'Sesay', createdAt: now, updatedAt: now },
    ],
    programOwners: [{ orgUnit: 'DiszpKrYNg8', trackedEntity: 'PQfMcpmXeFE', program: 'IpHINAT79UW' }],
  });

  // --- Legacy tracker (≤2.40) ---
  // One tracked entity instance in the shape 2.40's /api/trackedEntityInstances
  // returns (dxf2 TrackedEntityInstance): attributes inline, enrollments and
  // relationships as (here empty) arrays. The legacy enrollment example enrolls it.
  store.create('trackedEntityInstances', 'LcRd6Nyaq7T', {
    trackedEntityInstance: 'LcRd6Nyaq7T',
    trackedEntityType: 'nEenWmSyUEp',
    orgUnit: 'DiszpKrYNg8',
    created: now,
    lastUpdated: now,
    inactive: false,
    deleted: false,
    potentialDuplicate: false,
    featureType: 'NONE',
    attributes: [
      { attribute: 'w75KJ2mc4zz', displayName: 'First name', valueType: 'TEXT', value: 'Aminata', created: now, lastUpdated: now },
      { attribute: 'zDhUuAYrxNC', displayName: 'Last name', valueType: 'TEXT', value: 'Kamara', created: now, lastUpdated: now },
    ],
    enrollments: [],
    relationships: [],
    programOwners: [{ ownerOrgUnit: 'DiszpKrYNg8', program: 'IpHINAT79UW', trackedEntityInstance: 'LcRd6Nyaq7T' }],
  });
}
