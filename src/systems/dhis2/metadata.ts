import type { DataStore } from '../../store.js';

/**
 * Seed records for the metadata resources around the org units, data elements
 * and program in seed.ts. Ids, names and codes are those of DHIS2's own Sierra
 * Leone demo database, so a uid copied from a DHIS2 tutorial resolves here too.
 */

const DEFAULT_COMBO = { id: 'bjDvmb4bfuf', name: 'default' };
const PROGRAM = { id: 'IpHINAT79UW', name: 'Child Programme' };

export const ADMIN_USER = {
  id: 'xE7jOejl9FI',
  username: 'admin',
  firstName: 'John',
  surname: 'Traore',
  name: 'John Traore',
  email: 'john.traore@example.org',
  jobTitle: 'Super user',
  organisationUnits: [{ id: 'ImspTQPwCqd', name: 'Sierra Leone' }],
  userRoles: [{ id: 'Ufph3mGRmMo', name: 'Superuser' }],
  userGroups: [{ id: 'w900PX10L7O', name: '_DATASET_M and E Officer' }],
};

const dataSet = (id: string, code: string, name: string, dataElements: { id: string; name: string }[]) => ({
  id,
  code,
  name,
  shortName: name,
  periodType: 'Monthly',
  formType: 'DEFAULT',
  dimensionItemType: 'REPORTING_RATE',
  categoryCombo: DEFAULT_COMBO,
  dataSetElements: dataElements.map((dataElement) => ({ dataElement })),
  organisationUnits: [{ id: 'DiszpKrYNg8', name: 'Ngelehun CHC' }],
  mobile: true,
  version: 21,
  expiryDays: 0,
  timelyDays: 15,
  openFuturePeriods: 12,
  openPeriodsAfterCoEndDate: 0,
});

const attribute = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  shortName: name,
  valueType: 'TEXT',
  aggregationType: 'NONE',
  preferredSearchOperator: 'LIKE',
  minCharactersToSearch: 0,
  unique: false,
  generated: false,
  confidential: false,
  ...extra,
});

const stage = (id: string, name: string, sortOrder: number, minDaysFromStart: number, dataElements: string[]) => ({
  id,
  name,
  sortOrder,
  minDaysFromStart,
  repeatable: false,
  program: PROGRAM,
  validationStrategy: 'ON_COMPLETE',
  formType: 'DEFAULT',
  featureType: 'NONE',
  programStageDataElements: dataElements.map((de, i) => ({ dataElement: { id: de }, compulsory: false, sortOrder: i })),
});

const METADATA: Record<string, Record<string, any>[]> = {
  organisationUnitLevels: [
    { id: 'H1KlN4QIauv', name: 'National', level: 1 },
    { id: 'wjP19dkFeIk', name: 'District', level: 2 },
    { id: 'tTUf91fCytl', name: 'Chiefdom', level: 3 },
    { id: 'm9lBJogzE95', name: 'Facility', level: 4 },
  ],
  organisationUnitGroups: [
    {
      id: 'CXw2yu5fodb',
      code: 'CHC',
      name: 'CHC',
      shortName: 'CHC',
      symbol: '16.png',
      aggregationType: 'NONE',
      featureType: 'NONE',
      dimensionItemType: 'ORGANISATION_UNIT_GROUP',
      organisationUnits: [{ id: 'DiszpKrYNg8', name: 'Ngelehun CHC' }],
      groupSets: [{ id: 'J5jldMd8OHv', name: 'Facility Type' }],
    },
    {
      id: 'oRVt7g429ZO',
      code: 'Public facilities',
      name: 'Public facilities',
      shortName: 'Public facilities',
      aggregationType: 'NONE',
      featureType: 'NONE',
      dimensionItemType: 'ORGANISATION_UNIT_GROUP',
      organisationUnits: [{ id: 'DiszpKrYNg8', name: 'Ngelehun CHC' }],
      groupSets: [{ id: 'Bpx0589u8y0', name: 'Facility Ownership' }],
    },
  ],
  organisationUnitGroupSets: [
    {
      id: 'J5jldMd8OHv',
      name: 'Facility Type',
      shortName: 'Facility Type',
      compulsory: true,
      dataDimension: true,
      dataDimensionType: 'DISAGGREGATION',
      aggregationType: 'NONE',
      valueType: 'TEXT',
      organisationUnitGroups: [{ id: 'CXw2yu5fodb', name: 'CHC' }],
    },
    {
      id: 'Bpx0589u8y0',
      name: 'Facility Ownership',
      shortName: 'Facility Ownership',
      compulsory: true,
      dataDimension: true,
      dataDimensionType: 'DISAGGREGATION',
      aggregationType: 'NONE',
      valueType: 'TEXT',
      organisationUnitGroups: [{ id: 'oRVt7g429ZO', name: 'Public facilities' }],
    },
  ],
  dataSets: [
    dataSet('BfMAe6Itzgt', 'DS_359711', 'Child Health', [
      { id: 's46m5MS0hxu', name: 'BCG doses given' },
      { id: 'pikOziyCXbM', name: 'OPV1 doses given' },
    ]),
    dataSet('pBOMPrpg1QX', 'DS_1148628', 'Mortality < 5 years', [
      { id: 'FTRrcoaog83', name: 'Accute Flaccid Paralysis (Deaths < 5 yrs)' },
      { id: 'eY5ehpbEsB7', name: 'Cholera (Deaths < 5 yrs)' },
      { id: 'Ix2HsbDMLea', name: 'Dysentery (Deaths < 5 yrs)' },
    ]),
  ],
  dataElementGroups: [
    {
      id: 'qfxEYY9xAl6',
      name: 'ANC',
      shortName: 'ANC',
      dataElements: [
        { id: 'fbfJHSPpUQD', name: 'ANC 1st visit' },
        { id: 'cYeuwXTCPkU', name: 'ANC 2nd visit' },
      ],
    },
  ],
  indicatorTypes: [
    { id: 'bWuNrMHEoZ0', name: 'Per cent', factor: 100, number: false },
    { id: 'JkWynlWMjJR', name: 'Number (Factor 1)', factor: 1, number: true },
  ],
  indicators: [
    {
      id: 'Uvn6LCg7dVU',
      code: 'IN_52486',
      name: 'ANC 1 Coverage',
      shortName: 'ANC 1 Coverage',
      description: 'Total 1st ANC visits (Fixed and outreach) by expected number of pregnant women.',
      dimensionItemType: 'INDICATOR',
      aggregationType: 'NONE',
      annualized: true,
      indicatorType: { id: 'bWuNrMHEoZ0', name: 'Per cent' },
      numerator: '#{fbfJHSPpUQD}',
      numeratorDescription: 'Total ANC 1 visits',
      denominator: '#{h0xKKjijTdI}',
      denominatorDescription: 'Estimated number of pregnant women',
    },
  ],
  indicatorGroups: [{ id: 'oehv9EO3vP7', name: 'ANC', indicators: [{ id: 'Uvn6LCg7dVU', name: 'ANC 1 Coverage' }] }],
  categories: [
    {
      id: 'GLevLNI9wkl',
      code: 'default',
      name: 'default',
      shortName: 'default',
      dataDimensionType: 'DISAGGREGATION',
      aggregationType: 'NONE',
      valueType: 'TEXT',
      categoryOptions: [{ id: 'xYerKDKCefk', name: 'default' }],
    },
    {
      id: 'KfdsGBcoiCa',
      name: 'Births attended by',
      shortName: 'Births attended by',
      dataDimensionType: 'DISAGGREGATION',
      aggregationType: 'NONE',
      valueType: 'TEXT',
      categoryOptions: [
        { id: 'TXGfLxZlInA', name: 'SECHN' },
        { id: 'QgULqw9YDu2', name: 'Midwives' },
      ],
    },
  ],
  categoryCombos: [
    {
      id: 'bjDvmb4bfuf',
      code: 'default',
      name: 'default',
      dataDimensionType: 'DISAGGREGATION',
      skipTotal: false,
      isDefault: true,
      categories: [{ id: 'GLevLNI9wkl', name: 'default' }],
      categoryOptionCombos: [{ id: 'HllvX50cXC0', name: 'default' }],
    },
  ],
  categoryOptionCombos: [
    {
      id: 'HllvX50cXC0',
      code: 'default',
      name: 'default',
      aggregationType: 'NONE',
      dimensionItemType: 'CATEGORY_OPTION',
      categoryCombo: DEFAULT_COMBO,
      categoryOptions: [{ id: 'xYerKDKCefk', name: 'default' }],
    },
  ],
  optionSets: [
    {
      id: 'pC3N9N77UmT',
      name: 'Gender',
      valueType: 'TEXT',
      version: 0,
      options: [
        { id: 'rBvjJYbMCVx', code: 'Male', name: 'Male' },
        { id: 'Mnp3oXrpAbK', code: 'Female', name: 'Female' },
      ],
    },
  ],
  options: [
    { id: 'rBvjJYbMCVx', code: 'Male', name: 'Male', sortOrder: 1, optionSet: { id: 'pC3N9N77UmT', name: 'Gender' } },
    { id: 'Mnp3oXrpAbK', code: 'Female', name: 'Female', sortOrder: 2, optionSet: { id: 'pC3N9N77UmT', name: 'Gender' } },
  ],
  trackedEntityAttributes: [
    attribute('w75KJ2mc4zz', 'First name', { code: 'MMD_PER_NAM' }),
    attribute('zDhUuAYrxNC', 'Last name'),
    attribute('cejWyOfXge6', 'Gender', { optionSet: { id: 'pC3N9N77UmT', name: 'Gender' }, optionSetValue: true }),
    attribute('lZGmxYbs97q', 'Unique ID', { code: 'MMD_PER_ID', unique: true }),
  ],
  programStages: [
    stage('A03MvHHogjR', 'Birth', 1, 0, ['a3kGcGDCuk6']),
    stage('ZzYYXq4fJie', 'Baby Postnatal', 2, 6, ['X8zyunlgUfM']),
  ],
  programIndicators: [
    {
      id: 'p2Zxg0wcPQ3',
      name: 'BCG doses',
      shortName: 'BCG doses',
      program: PROGRAM,
      expression: '#{A03MvHHogjR.bx6fsa0t90x}',
      aggregationType: 'SUM',
      analyticsType: 'EVENT',
    },
  ],
  programRules: [
    {
      id: 'NAgjOfWMXg6',
      name: 'Ask for comment for low apgar',
      program: PROGRAM,
      condition: "#{apgarscore} >= 0 && #{apgarscore} < 4 && #{apgarcomment} == ''",
    },
  ],
  relationshipTypes: [
    {
      id: 'wJ1UZTcmY20',
      name: 'Birth to Baby postnatal',
      bidirectional: true,
      fromToName: 'Birth to Baby postnatal',
      toFromName: 'Baby postnatal to Birth',
    },
  ],
  validationRules: [
    {
      id: 'ZoG4yXZi3c3',
      name: 'ANC 2 <= ANC 1',
      description: 'ANC 2 cannot be higher than ANC 1',
      instruction: 'ANC 2 cannot be higher than ANC 1',
      importance: 'MEDIUM',
      operator: 'less_than_or_equal_to',
      periodType: 'Monthly',
      aggregationType: 'NONE',
      dimensionItemType: 'DATA_ELEMENT',
      leftSide: { expression: '#{cYeuwXTCPkU}', description: 'ANC 2', slidingWindow: false, missingValueStrategy: 'NEVER_SKIP' },
      rightSide: { expression: '#{fbfJHSPpUQD}', description: 'ANC 1', slidingWindow: false, missingValueStrategy: 'NEVER_SKIP' },
    },
  ],
  legendSets: [
    {
      id: 'Yf6UHoPkdS6',
      name: 'Age 10y interval',
      legends: [
        { id: 'pZzk1L4Blf1', name: '0 - 10', startValue: 0, endValue: 10, color: '#FFFFFF' },
        { id: 'OyVUzWsX8UF', name: '10 - 20', startValue: 10, endValue: 20, color: '#ffffe5' },
      ],
    },
  ],
  constants: [
    { id: 'bCqvfPR02Im', name: 'Pi', shortName: 'Pi', value: 3.14 },
    { id: 'Gfd3ppDfq8E', name: 'Commodity ordering overhead', shortName: 'Commodity ordering overhead', value: 5 },
  ],
  attributes: [
    { id: 'DnrLSdo4hMl', name: 'Alternative name', shortName: 'Alternative name', valueType: 'TEXT', unique: false, mandatory: false },
    { id: 'ihn1wb9eho8', name: 'Catchment area', shortName: 'Catchment area', valueType: 'GEOJSON', unique: false, mandatory: false },
  ],
  users: [
    ADMIN_USER,
    {
      id: 'DXyJmlo9rge',
      username: 'android',
      firstName: 'John',
      surname: 'Barnes',
      name: 'John Barnes',
      organisationUnits: [{ id: 'DiszpKrYNg8', name: 'Ngelehun CHC' }],
      userRoles: [{ id: 'TMK9CMZ2V98', name: 'Child Health Tracker' }],
      userGroups: [],
    },
  ],
  userGroups: [
    {
      id: 'w900PX10L7O',
      name: '_DATASET_M and E Officer',
      users: [{ id: ADMIN_USER.id, name: ADMIN_USER.name }],
    },
  ],
  userRoles: [
    { id: 'Ufph3mGRmMo', name: 'Superuser', description: 'Superuser', authorities: ['ALL'] },
    {
      id: 'TMK9CMZ2V98',
      name: 'Child Health Tracker',
      description: 'Child Health Tracker',
      authorities: ['F_TRACKED_ENTITY_INSTANCE_SEARCH_IN_ALL_ORGUNITS', 'M_dhis-web-tracker-capture'],
    },
  ],
  sqlViews: [
    {
      id: 'qMYMT0iUGkG',
      name: 'Data element by value type',
      type: 'QUERY',
      cacheStrategy: 'NO_CACHE',
      sqlQuery: "select * from dataelement where valuetype='${valueType}';",
    },
  ],
  visualizations: [{ id: 'UlfTKWZWV4u', name: 'ANC: 1 and 3 coverage Yearly', type: 'BAR' }],
  dashboards: [{ id: 'nghVC4wtyzi', name: 'Antenatal Care', dashboardItems: [] }],
};

/** System settings, one record per key (GET /api/systemSettings renders them as one object). */
const SETTINGS: Record<string, unknown> = {
  applicationTitle: 'DHIS 2 Demo - Sierra Leone',
  keyFlag: 'sierra_leone',
  keyUiLocale: 'en',
  keyCalendar: 'iso8601',
  keyDateFormat: 'yyyy-MM-dd',
  analysisRelativePeriod: 'LAST_12_MONTHS',
};

export function seedMetadata(store: DataStore, now: string): void {
  for (const [key, value] of Object.entries(SETTINGS)) store.create('systemSettings', key, { key, value });
  for (const [collection, records] of Object.entries(METADATA)) {
    for (const r of records) store.create(collection, r.id, { created: now, lastUpdated: now, ...r });
  }
}
