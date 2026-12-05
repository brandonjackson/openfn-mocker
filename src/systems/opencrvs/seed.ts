import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * OpenCRVS seed (civil-registration & vital-statistics Digital Public Good).
 *
 * Shapes follow the vendor's own OpenAPI documents for v2 (`release-2.1.3`):
 *  - `administrativeAreas` and `locations` are stored as `{ id, parentId |
 *    administrativeAreaId [, locationType], versions[] }`; the plugin projects
 *    each onto the vendor's response object (top-level name/externalId/status
 *    taken from the version in effect today, see plugin.ts). Ids are uuids; the
 *    admin tree is `parentId`, and a location points at its area through
 *    `administrativeAreaId` (no `partOf`/`jurisdictionType`: those were v1 FHIR
 *    Location fields).
 *  - `events` records are `EventDocument`s — `{ id, type, createdAt, updatedAt,
 *    actions, trackingId }`. There is no top-level `status`, `registrationNumber`
 *    or `data`: an event's history lives in `actions[]` (CREATE, NOTIFY, DECLARE,
 *    REGISTER, …), each carrying the declaration fields it contributed, and the
 *    status/registration number are *derived* from that list (see plugin.ts).
 *
 * The cast (Sierra Leone: Bo district, Ngelehun CHC) matches the rest of the
 * default dataset. All names are synthetic.
 */

/** Location ids — uuids, as v2 requires. Exported so plugin/tests can reference them. */
export const LOCATIONS = {
  country: '8f2a6e04-5d3b-4a9c-9f21-7c6b1d0e45a3',
  district: 'b41c7d28-9e60-4f13-8a5d-2c9f6b3e84d7',
  facility: '6d9e3b51-2a47-4c88-b16f-5e0a7d4c93b2',
  office: 'c73f0a16-8b52-4d6e-9c47-1f8e5a2b60d9',
  kenema: 'e2b84c19-6a3d-4f50-9b17-8d4c2e6a0f35',
} as const;

/** Version ids of the seeded location / administrative-area histories. */
export const VERSIONS = {
  country: '3a7c5e91-0b24-4d6f-8e13-5c9a2b7d4f60',
  district: '5d1f8b36-7c42-4e95-a0b8-9e3c6d2f1a74',
  districtPending: '7e4a2c58-1d93-4b06-9f2e-3b8d5a6c0e17',
  kenema: '91c6d3a7-4e58-4f21-b6d0-2a7e9c5b3f48',
  facility: 'a2e9f064-8b31-4c75-9d4a-6f1b3e8c2d59',
  office: 'b8d47e12-5f69-4a3c-8e06-1c9f2a7b4d83',
  officePending: 'd06b9a35-2c74-4e18-b5f9-7a3e1d8c6b20',
} as const;

/** Seeded event ids, referenced by the guide/usage examples and the tests. */
export const EVENTS = {
  birth: '2e5c9a71-4b3d-4e82-a9f6-0c7d1b8e35a4',
  death: '9a1f4c60-7d28-4b53-8e9a-3f6c2d0b71e5',
} as const;

/** Synthetic users the seeded actions are attributed to. */
const REGISTRAR = '0f9d2b57-4c83-41ae-9e36-8b1a7d5c204e';
const FIELD_AGENT = 'a7c31e68-2d94-4f07-b52a-3e8d6c1f9074';

export function seed(store: DataStore, _config: SystemConfig): void {
  // v2.1 splits the old flat location list in two: the administrative tree
  // (country > district) is its own `administrative-areas` resource, and
  // `locations` holds only offices and facilities, each pointing at the area
  // it sits in. Both are versioned: every record carries its full `versions[]`
  // history, and the top-level name/externalId/status are the version in effect
  // today. A version dated in the future is "pending" and can be withdrawn.
  const v = (versionId: string, name: string, externalId: string | null, effectiveFrom = '0001-01-01', status = 'active') => ({
    versionId,
    effectiveFrom,
    name,
    externalId,
    status,
  });
  const administrativeAreas = [
    {
      id: LOCATIONS.country,
      parentId: null,
      versions: [v(VERSIONS.country, 'Sierra Leone', 'SL')],
    },
    {
      id: LOCATIONS.district,
      parentId: LOCATIONS.country,
      versions: [
        v(VERSIONS.district, 'Bo', 'BO'),
        // A scheduled rename that has not taken effect yet (withdrawable).
        v(VERSIONS.districtPending, 'Bo District', 'BO', '2030-01-01'),
      ],
    },
    {
      id: LOCATIONS.kenema,
      parentId: LOCATIONS.country,
      versions: [v(VERSIONS.kenema, 'Kenema', 'KE')],
    },
  ];
  for (const a of administrativeAreas) store.create('administrativeAreas', a.id, a);

  const locations = [
    {
      id: LOCATIONS.facility,
      administrativeAreaId: LOCATIONS.district,
      locationType: 'HEALTH_FACILITY',
      versions: [v(VERSIONS.facility, 'Ngelehun CHC', 'HPGiE9Jjh2r')],
    },
    {
      id: LOCATIONS.office,
      administrativeAreaId: LOCATIONS.district,
      locationType: 'CRVS_OFFICE',
      versions: [
        v(VERSIONS.office, 'Bo District Office', null),
        // A scheduled rename that has not taken effect yet (withdrawable).
        v(VERSIONS.officePending, 'Bo Civil Registry Office', null, '2030-01-01'),
      ],
    },
  ];
  for (const l of locations) store.create('locations', l.id, l);

  const events = [
    {
      // A completed birth registration: created, declared, registered.
      id: EVENTS.birth,
      type: 'v2.birth',
      createdAt: '2024-02-01T09:00:00.000Z',
      updatedAt: '2024-02-03T14:00:00.000Z',
      trackingId: 'BQSQGYH',
      actions: [
        {
          id: '1c8b5d37-6e94-4a21-9b7f-2d4e8c0a6f31',
          type: 'CREATE',
          status: 'Accepted',
          transactionId: 'seed-birth-create',
          createdAt: '2024-02-01T09:00:00.000Z',
          createdBy: FIELD_AGENT,
          createdByRole: 'FIELD_AGENT',
          createdByUserType: 'user',
          createdAtLocation: LOCATIONS.office,
          declaration: {},
        },
        {
          id: '4f2e7a90-3c15-4d68-ab29-6e0b7c4d1a83',
          type: 'DECLARE',
          status: 'Accepted',
          transactionId: 'seed-birth-declare',
          createdAt: '2024-02-02T11:30:00.000Z',
          createdBy: FIELD_AGENT,
          createdByRole: 'FIELD_AGENT',
          createdByUserType: 'user',
          createdAtLocation: LOCATIONS.office,
          declaration: {
            'child.name': { firstname: 'Amina', surname: 'Kamara' },
            'child.dob': '2024-01-28',
            'child.gender': 'female',
            'child.placeOfBirth': LOCATIONS.facility,
          },
        },
        {
          id: '7b3d1e59-8a26-4c47-9d05-1a6f2e8b473c',
          type: 'REGISTER',
          status: 'Accepted',
          transactionId: 'seed-birth-register',
          createdAt: '2024-02-03T14:00:00.000Z',
          createdBy: REGISTRAR,
          createdByRole: 'LOCAL_REGISTRAR',
          createdByUserType: 'user',
          createdAtLocation: LOCATIONS.office,
          declaration: {},
          registrationNumber: '2024BQSQGYH',
        },
      ],
    },
    {
      // A death event still at the declared stage (notified from the field first).
      id: EVENTS.death,
      type: 'v2.death',
      createdAt: '2024-02-10T10:00:00.000Z',
      updatedAt: '2024-02-10T12:15:00.000Z',
      trackingId: 'DFGTR12',
      actions: [
        {
          id: '3a6e2c84-5f71-4b39-8c62-9d0a4f1e7b58',
          type: 'CREATE',
          status: 'Accepted',
          transactionId: 'seed-death-create',
          createdAt: '2024-02-10T10:00:00.000Z',
          createdBy: FIELD_AGENT,
          createdByRole: 'FIELD_AGENT',
          createdByUserType: 'system',
          createdAtLocation: LOCATIONS.office,
          declaration: {},
        },
        {
          id: '5d0b7f43-1a29-4e65-b83c-7f2e6a9d40c1',
          type: 'NOTIFY',
          status: 'Accepted',
          transactionId: 'seed-death-notify',
          createdAt: '2024-02-10T10:05:00.000Z',
          createdBy: FIELD_AGENT,
          createdByRole: 'FIELD_AGENT',
          createdByUserType: 'system',
          createdAtLocation: LOCATIONS.office,
          declaration: {
            'deceased.name': { firstname: 'John', surname: 'Smith' },
            'deceased.dod': '2024-02-08',
          },
        },
        {
          id: '8c4a0d62-9b37-4f18-92e5-6a1d3b7c085f',
          type: 'DECLARE',
          status: 'Accepted',
          transactionId: 'seed-death-declare',
          createdAt: '2024-02-10T12:15:00.000Z',
          createdBy: REGISTRAR,
          createdByRole: 'LOCAL_REGISTRAR',
          createdByUserType: 'user',
          createdAtLocation: LOCATIONS.office,
          declaration: {},
        },
      ],
    },
  ];
  for (const e of events) store.create('events', e.id, e);
}
