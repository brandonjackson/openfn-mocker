import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the dhis2 system: its blurb and the runnable example
 * requests shown on the sandbox "API" tab. Co-located with this system's seed
 * data and imported onto the plugin (`MockSystemPlugin.guide`); rendered by the
 * sandbox and referenced by usage examples' `apiRef` cross-links.
 */
export const guide: SystemGuide = {
  title: 'DHIS2',
  docs: 'https://docs.openfn.org/adaptors/packages/dhis2-docs',
  blurb:
    'Aggregate + tracker health data, seeded with the ids of DHIS2\'s own Sierra Leone demo. Lists carry a pager and a resource-typed array, and take filter, fields, order and paging as DHIS2 does. Covered: metadata CRUD for any resource type, /api/tracker (sync and async imports, exports), data value sets and completeness, /api/analytics, the data store, users and system settings, all with an optional /api/{version}/ segment. The version setting picks the tracker export shape: { instances } up to 2.40, { pager, events } from 2.41.',
  auth: 'Basic',
  examples: [
    { method: 'GET', path: '/api/system/info', label: 'Server version and context path' },
    {
      id: 'listOrgUnits',
      method: 'GET',
      path: '/api/organisationUnits',
      label: 'Org-unit hierarchy (pager + typed array)',
    },
    {
      method: 'GET',
      path: '/api/organisationUnits?filter=name:eq:Bo',
      label: 'Server-side filter (field:op:value)',
    },
    {
      method: 'GET',
      id: 'getProgram',
      path: '/api/programs/IpHINAT79UW',
      label: 'Single program (Child Programme) with two stages',
    },
    {
      id: 'createLegacyTei',
      method: 'POST',
      path: '/api/trackedEntityInstances',
      label: 'Create a tracked entity: returns an ImportSummary, then read it back above',
      body: JSON.stringify(
        {
          trackedEntityType: 'nEenWmSyUEp',
          orgUnit: 'DiszpKrYNg8',
          attributes: [{ attribute: 'w75KJ2mc4zz', value: 'Jane' }],
        },
        null,
        2
      ),
    },
    {
      id: 'trackerImport',
      method: 'POST',
      path: '/api/tracker?importStrategy=CREATE_AND_UPDATE&async=false',
      label: 'New Tracker API: import events/trackedEntities (bundleReport)',
      body: JSON.stringify(
        {
          events: [
            { program: 'IpHINAT79UW', programStage: 'A03MvHHogjR', orgUnit: 'DiszpKrYNg8', status: 'COMPLETED' },
          ],
        },
        null,
        2
      ),
    },
    {
      id: 'trackerExport',
      method: 'GET',
      path: '/api/tracker/events',
      label: 'Tracker export (shape follows the configured version)',
    },
    {
      method: 'GET',
      path: '/api/tracker/trackedEntities/PQfMcpmXeFE?program=IpHINAT79UW',
      label: 'New Tracker API: one tracked entity by UID, attributes inline',
    },
    {
      method: 'GET',
      path: '/api/analytics?dimension=dx:fbfJHSPpUQD&dimension=pe:202401&dimension=ou:ImspTQPwCqd',
      label: 'Analytics grid (headers + rows + metaData)',
    },
    { method: 'GET', path: '/api/schemas/dataElement', label: 'Metadata schema for a resource type' },
    {
      method: 'GET',
      path: '/api/40/organisationUnits',
      label: 'Optional API version segment (/api/{version}/…)',
    },
    // Metadata reads: get('<resource>') / get('<resource>/<uid>').
    { method: 'GET', path: '/api/organisationUnits/DiszpKrYNg8', label: 'Single org unit (parent is an {id} reference)' },
    {
      method: 'GET',
      path: '/api/dataElements?fields=id,name,valueType,domainType,aggregationType',
      label: 'Data elements (pager + typed array)',
    },
    { method: 'GET', path: '/api/dataElements/fbfJHSPpUQD', label: 'Single data element' },
    { method: 'GET', path: '/api/programs', label: 'Programs list' },
    {
      method: 'GET',
      path: '/api/trackedEntityTypes?paging=false',
      label: 'Tracked entity types, unpaged (what the adaptor metadata helper reads)',
    },
    { method: 'GET', path: '/api/trackedEntityTypes/nEenWmSyUEp', label: 'Single tracked entity type (Person)' },
    // Metadata writes: create / update / http.patch / destroy on a data element.
    {
      method: 'POST',
      path: '/api/dataElements',
      label: 'Create a data element: 201 Created + ObjectReport',
      body: JSON.stringify(
        {
          id: 'rQLFnNXXIL0',
          name: 'ANC 3rd visit',
          shortName: 'ANC 3rd visit',
          valueType: 'NUMBER',
          domainType: 'AGGREGATE',
          aggregationType: 'SUM',
        },
        null,
        2
      ),
    },
    {
      method: 'PUT',
      path: '/api/dataElements/rQLFnNXXIL0',
      label: 'Replace a data element (update): ObjectReport',
      body: JSON.stringify(
        {
          name: 'ANC 3rd visit',
          shortName: 'ANC 3rd',
          valueType: 'NUMBER',
          domainType: 'AGGREGATE',
          aggregationType: 'SUM',
        },
        null,
        2
      ),
    },
    {
      method: 'PATCH',
      id: 'patchDataElement',
      path: '/api/dataElements/rQLFnNXXIL0',
      label: 'Partially update a data element with a JSON Patch',
      contentType: 'application/json-patch+json',
      body: JSON.stringify([{ op: 'replace', path: '/name', value: 'ANC 3rd visit (updated)' }], null, 2),
    },
    { method: 'DELETE', path: '/api/dataElements/rQLFnNXXIL0', label: 'Delete a data element (destroy): ObjectReport' },
    {
      method: 'POST',
      path: '/api/organisationUnits',
      label: 'Create an org unit under Bo',
      body: JSON.stringify(
        {
          name: 'Gbo CHP',
          shortName: 'Gbo CHP',
          openingDate: '2024-01-01T00:00:00.000Z',
          parent: { id: 'O6uvpzGd5pu' },
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/metadata',
      label: 'Metadata import: a bundle of collections, answered with an ImportReport',
      body: JSON.stringify(
        {
          dataElements: [
            {
              name: 'ANC 4th visit',
              shortName: 'ANC 4th visit',
              valueType: 'NUMBER',
              domainType: 'AGGREGATE',
              aggregationType: 'SUM',
            },
          ],
        },
        null,
        2
      ),
    },
    // Aggregate data values.
    {
      method: 'POST',
      path: '/api/dataValueSets',
      label: 'Import aggregate data values: ImportSummary',
      body: JSON.stringify(
        {
          dataSet: 'pBOMPrpg1QX',
          period: '202401',
          orgUnit: 'DiszpKrYNg8',
          dataValues: [
            { dataElement: 'fbfJHSPpUQD', value: '12' },
            { dataElement: 'cYeuwXTCPkU', value: '9' },
          ],
        },
        null,
        2
      ),
    },
    {
      method: 'GET',
      path: '/api/dataValueSets?dataSet=pBOMPrpg1QX&period=202401&orgUnit=DiszpKrYNg8',
      label: 'Read those data values back',
    },
    // The metadata a job looks up before it can write: which facility, data set, option, attribute.
    {
      method: 'GET',
      path: '/api/organisationUnits?level=4&fields=id,code,name,parent[id,name],geometry&paging=false',
      label: 'All facilities (org units at level 4)',
    },
    {
      method: 'GET',
      path: '/api/organisationUnits/O6uvpzGd5pu/children?fields=id,code,name',
      label: 'Children of an org unit',
    },
    {
      method: 'GET',
      path: '/api/organisationUnitLevels?fields=id,name,level&order=level:asc&paging=false',
      label: 'Names of the hierarchy levels',
    },
    {
      method: 'GET',
      path: '/api/organisationUnitGroups?fields=id,code,name,groupSets[id,name]',
      label: 'Org unit groups and the group sets they belong to',
    },
    {
      method: 'GET',
      path: '/api/organisationUnitGroups/CXw2yu5fodb?fields=id,name,organisationUnits[id,name]',
      label: 'Facilities in one group (CHC)',
    },
    {
      method: 'GET',
      path: '/api/organisationUnitGroupSets?fields=id,name,compulsory,organisationUnitGroups[id,name]',
      label: 'Org unit group sets (facility type, ownership)',
    },
    {
      method: 'GET',
      path: '/api/geoFeatures?ou=ou:LEVEL-4',
      label: 'Facility coordinates for a map',
    },
    {
      method: 'GET',
      path: '/api/dataSets?fields=id,code,name,periodType&filter=name:ilike:mortality',
      label: 'Find a data set by name',
    },
    {
      method: 'GET',
      path: '/api/dataSets/pBOMPrpg1QX?fields=id,name,periodType,dataSetElements[dataElement[id,name]],organisationUnits[id,name]',
      label: 'What a data set collects, and where',
    },
    {
      method: 'GET',
      path: '/api/dataElementGroups?fields=id,name,dataElements[id,name]',
      label: 'Data element groups and their members',
    },
    {
      method: 'GET',
      path: '/api/categoryCombos?fields=id,name,dataDimensionType,categories[id,name],categoryOptionCombos[id,name]',
      label: 'Category combos: the disaggregations a data value can carry',
    },
    {
      method: 'GET',
      path: '/api/categoryOptionCombos?fields=id,code,name,categoryCombo[id]',
      label: 'Category option combos',
    },
    {
      method: 'GET',
      path: '/api/categories?fields=id,name,dataDimensionType,categoryOptions[id,name]',
      label: 'Categories and their options',
    },
    {
      method: 'GET',
      path: '/api/indicators?fields=id,code,name,numerator,denominator,indicatorType[id,name,factor]',
      label: 'Indicators with their formulas',
    },
    {
      method: 'GET',
      path: '/api/indicatorTypes?fields=id,name,factor&paging=false',
      label: 'Indicator types (the factor a result is multiplied by)',
    },
    {
      method: 'GET',
      path: '/api/indicatorGroups?fields=id,name,indicators[id,name]',
      label: 'Indicator groups',
    },
    {
      method: 'GET',
      path: '/api/optionSets?fields=id,name,valueType,options[id,code,name]',
      label: 'Option sets with their options (code lists)',
    },
    {
      method: 'GET',
      path: '/api/optionSets/pC3N9N77UmT?fields=id,name,options[code,name]',
      label: 'One option set (Gender)',
    },
    {
      method: 'GET',
      path: '/api/optionSets/pC3N9N77UmT/options?fields=code,name',
      label: 'Just the options of a set',
    },
    {
      method: 'GET',
      path: '/api/options?fields=id,code,name,optionSet[id]&filter=optionSet.id:eq:pC3N9N77UmT&order=sortOrder:asc',
      label: 'Options filtered by a nested property',
    },
    {
      method: 'GET',
      path: '/api/trackedEntityAttributes?fields=id,code,name,valueType,unique,optionSet[id]',
      label: 'Tracked entity attributes: the uids a registration needs',
    },
    {
      method: 'GET',
      path: '/api/programStages?fields=id,name,program[id],programStageDataElements[dataElement[id]]&filter=program.id:eq:IpHINAT79UW',
      label: 'Stages of a program and the data elements they record',
    },
    {
      method: 'GET',
      path: '/api/programIndicators?fields=id,name,program[id],expression,aggregationType,analyticsType',
      label: 'Program indicators',
    },
    {
      method: 'GET',
      path: '/api/programRules?fields=id,name,condition,program[id]',
      label: 'Program rules',
    },
    {
      method: 'GET',
      path: '/api/relationshipTypes?fields=id,name,bidirectional,fromToName,toFromName',
      label: 'Relationship types',
    },
    {
      method: 'GET',
      path: '/api/validationRules?fields=id,name,operator,importance,leftSide[expression],rightSide[expression]',
      label: 'Validation rules',
    },
    {
      method: 'GET',
      path: '/api/legendSets?fields=id,name,legends[id,name,startValue,endValue,color]',
      label: 'Legend sets (colour bands)',
    },
    {
      method: 'GET',
      path: '/api/constants?fields=id,name,value',
      label: 'Constants',
    },
    {
      method: 'GET',
      path: '/api/attributes?fields=id,name,valueType,mandatory',
      label: 'Metadata attributes (custom fields on org units and the like)',
    },
    {
      method: 'GET',
      path: '/api/dataItems?filter=dimensionItemType:in:[DATA_ELEMENT,INDICATOR]&filter=displayName:ilike:anc',
      label: 'Search everything analytics can report on',
    },
    {
      method: 'GET',
      path: '/api/metadata?dataElements=true&optionSets=true&fields=id,code,name&filter=name:ilike:n',
      label: 'Metadata export: several types in one request',
    },
    {
      method: 'GET',
      path: '/api/resources',
      label: 'Every resource type the server has',
    },
    {
      method: 'GET',
      path: '/api/schemas?fields=name,plural,klass',
      label: 'Metadata schemas',
    },
    {
      method: 'GET',
      path: '/api/periodTypes',
      label: 'Period types and their ISO formats',
    },
    // Users, sharing and the system itself.
    {
      method: 'GET',
      path: '/api/me?fields=id,username,name,authorities,organisationUnits[id,name]',
      label: 'Who this credential is, and what it may do',
    },
    {
      method: 'GET',
      path: '/api/me/authorities',
      label: 'Authorities of the current user',
    },
    {
      method: 'GET',
      path: '/api/users?fields=id,username,name,organisationUnits[id],userRoles[id,name]&filter=name:ilike:john',
      label: 'Find users',
    },
    {
      method: 'GET',
      path: '/api/userLookup?query=barnes',
      label: 'Look a user up by name or username',
    },
    {
      method: 'GET',
      path: '/api/userGroups?fields=id,name,users[id,name]',
      label: 'User groups',
    },
    {
      method: 'GET',
      path: '/api/userRoles?fields=id,name,authorities',
      label: 'User roles and their authorities',
    },
    {
      method: 'GET',
      path: '/api/sharing?type=dataSet&id=pBOMPrpg1QX',
      label: 'Who may see and enter data for a data set',
    },
    { method: 'GET', path: '/api/system/ping', label: 'Is the server up?' },
    {
      method: 'GET',
      path: '/api/system/id?limit=3',
      label: 'Generate DHIS2 uids',
    },
    {
      method: 'GET',
      path: '/api/systemSettings?key=applicationTitle&key=keyCalendar',
      label: 'System settings by key',
    },
    {
      method: 'GET',
      path: '/api/sqlViews?fields=id,name,type,sqlQuery',
      label: 'SQL views',
    },
    {
      method: 'GET',
      path: '/api/sqlViews/qMYMT0iUGkG/data?var=valueType:INTEGER',
      label: 'Run a parameterised SQL view',
    },
    {
      method: 'GET',
      path: '/api/dashboards?fields=id,name',
      label: 'Dashboards',
    },
    {
      method: 'GET',
      path: '/api/visualizations?fields=id,name,type',
      label: 'Visualizations',
    },
    // Reporting: single values, completeness, analytics.
    {
      method: 'GET',
      path: '/api/dataValues?de=Ix2HsbDMLea&pe=202501&ou=DiszpKrYNg8',
      label: 'One aggregate data value',
    },
    {
      method: 'POST',
      path: '/api/dataValues?de=s46m5MS0hxu&pe=202501&ou=DiszpKrYNg8&value=31',
      label: 'Save one data value (201, no body)',
    },
    {
      method: 'POST',
      path: '/api/completeDataSetRegistrations',
      label: 'Mark a report complete',
      body: JSON.stringify({"completeDataSetRegistrations": [{"dataSet": "pBOMPrpg1QX", "period": "202502", "organisationUnit": "DiszpKrYNg8", "completed": true}]}, null, 2),
    },
    {
      method: 'GET',
      path: '/api/completeDataSetRegistrations?dataSet=pBOMPrpg1QX&orgUnit=O6uvpzGd5pu&children=true&startDate=2025-01-01&endDate=2025-12-31',
      label: 'Which reports are complete',
    },
    {
      method: 'POST',
      path: '/api/resourceTables/analytics?lastYears=2',
      label: 'Rebuild the analytics tables (queues a job)',
    },
    // Tracker: import with chosen uids, read back, follow an async import.
    {
      method: 'POST',
      path: '/api/tracker?importStrategy=CREATE_AND_UPDATE&async=false',
      label: 'Register a person, enrol them and record two linked visits in one request',
      body: JSON.stringify({"trackedEntities": [{"trackedEntity": "Kj6vYde4LHh", "trackedEntityType": "nEenWmSyUEp", "orgUnit": "DiszpKrYNg8", "attributes": [{"attribute": "w75KJ2mc4zz", "value": "Mariama"}, {"attribute": "zDhUuAYrxNC", "value": "Bangura"}]}], "enrollments": [{"enrollment": "MNWZ6hnuhSw", "trackedEntity": "Kj6vYde4LHh", "program": "IpHINAT79UW", "orgUnit": "DiszpKrYNg8", "status": "ACTIVE", "enrolledAt": "2026-01-12T00:00:00.000Z", "occurredAt": "2026-01-12T00:00:00.000Z"}], "events": [{"event": "ZwwuwNp6gVd", "enrollment": "MNWZ6hnuhSw", "trackedEntity": "Kj6vYde4LHh", "program": "IpHINAT79UW", "programStage": "A03MvHHogjR", "orgUnit": "DiszpKrYNg8", "status": "COMPLETED", "occurredAt": "2026-01-12T00:00:00.000Z", "dataValues": [{"dataElement": "UXz7xuGCEhU", "value": "3200"}]}, {"event": "h1VCRfHIJAA", "enrollment": "MNWZ6hnuhSw", "trackedEntity": "Kj6vYde4LHh", "program": "IpHINAT79UW", "programStage": "ZzYYXq4fJie", "orgUnit": "DiszpKrYNg8", "status": "ACTIVE", "occurredAt": "2026-01-19T00:00:00.000Z"}], "relationships": [{"relationship": "zMtSvtxxwoj", "relationshipType": "wJ1UZTcmY20", "from": {"event": {"event": "ZwwuwNp6gVd"}}, "to": {"event": {"event": "h1VCRfHIJAA"}}}]}, null, 2),
    },
    {
      method: 'GET',
      path: '/api/tracker/trackedEntities?program=IpHINAT79UW&orgUnits=O6uvpzGd5pu&orgUnitMode=DESCENDANTS&filter=w75KJ2mc4zz:ilike:mari&fields=trackedEntity,orgUnit,attributes[attribute,value]',
      label: 'Find a person by attribute anywhere in a district',
    },
    {
      method: 'GET',
      path: '/api/tracker/enrollments?program=IpHINAT79UW&orgUnits=DiszpKrYNg8&status=ACTIVE',
      label: 'Active enrollments at a facility',
    },
    {
      method: 'GET',
      path: '/api/tracker/enrollments/MNWZ6hnuhSw',
      label: 'One enrollment',
    },
    {
      method: 'GET',
      path: '/api/tracker/events/ZwwuwNp6gVd?fields=event,status,occurredAt,dataValues[dataElement,value]',
      label: 'One event with its data values',
    },
    {
      method: 'GET',
      path: '/api/tracker/relationships?event=ZwwuwNp6gVd',
      label: 'Relationships of an event',
    },
    {
      method: 'GET',
      path: '/api/tracker/relationships/zMtSvtxxwoj?fields=relationship,relationshipType,from,to',
      label: 'One relationship',
    },
    {
      method: 'GET',
      path: '/api/tracker/jobs/PQK63sMwjQp',
      label: 'Progress of an import sent with async=true',
    },
    {
      method: 'GET',
      path: '/api/tracker/jobs/PQK63sMwjQp/report',
      label: 'Its import report, once completed',
    },
    {
      method: 'POST',
      path: '/api/43/tracker?importStrategy=DELETE&async=false',
      label: 'Delete an event, through a versioned path (what destroy() sends when apiVersion is set)',
      body: JSON.stringify({ events: [{ event: 'h1VCRfHIJAA' }] }, null, 2),
    },
    {
      method: 'GET',
      path: '/api/analytics/events/query/IpHINAT79UW?dimension=pe:LAST_12_MONTHS&dimension=ou:ImspTQPwCqd&stage=A03MvHHogjR',
      label: 'Line list of a program stage from analytics',
    },
    // Data store: key-value storage for a workflow's cursors and settings.
    {
      method: 'GET',
      path: '/api/dataStore',
      label: 'Data store namespaces',
    },
    {
      method: 'PUT',
      path: '/api/dataStore/facility-sync/cursor',
      label: 'Save a sync cursor (created or replaced)',
      body: JSON.stringify("2026-02-01T00:00:00Z", null, 2),
    },
    {
      method: 'GET',
      path: '/api/dataStore/facility-sync/cursor',
      label: 'Read the cursor back',
    },
    {
      method: 'GET',
      path: '/api/dataStore/facility-sync?fields=.',
      label: 'Every entry in a namespace, with values',
    },
    {
      method: 'POST',
      path: '/api/dataStore/facility-sync/district',
      label: 'Add a key (409 if it exists)',
      body: JSON.stringify("O6uvpzGd5pu", null, 2),
    },
    {
      method: 'DELETE',
      path: '/api/dataStore/facility-sync/district',
      label: 'Delete a key',
    },
    // Deprecated tracker API (DHIS2 2.40 and earlier; removed in 2.41). The
    // adaptor still calls these for get('events') / create('trackedEntityInstances').
    {
      method: 'GET',
      path: '/api/trackedEntityInstances?ou=DiszpKrYNg8',
      label: 'Legacy (≤2.40): list tracked entity instances',
    },
    {
      method: 'GET',
      path: '/api/trackedEntityInstances/LcRd6Nyaq7T?program=IpHINAT79UW',
      label: 'Legacy (≤2.40): one tracked entity instance, attributes inline',
    },
    {
      method: 'PUT',
      path: '/api/trackedEntityInstances/LcRd6Nyaq7T',
      label: 'Legacy (≤2.40): update a tracked entity instance (full body), answered with an ImportSummary',
      body: JSON.stringify(
        {
          trackedEntityType: 'nEenWmSyUEp',
          orgUnit: 'DiszpKrYNg8',
          attributes: [
            { attribute: 'w75KJ2mc4zz', value: 'Aminata' },
            { attribute: 'zDhUuAYrxNC', value: 'Conteh' },
          ],
        },
        null,
        2
      ),
    },
    {
      method: 'POST',
      path: '/api/events',
      label: 'Legacy (≤2.40): create an event, answered with ImportSummaries',
      body: JSON.stringify(
        {
          program: 'IpHINAT79UW',
          programStage: 'A03MvHHogjR',
          orgUnit: 'DiszpKrYNg8',
          eventDate: '2024-02-01',
          status: 'COMPLETED',
          dataValues: [{ dataElement: 'qrur9Dvnyt5', value: '22' }],
        },
        null,
        2
      ),
    },
    { method: 'GET', path: '/api/events?orgUnit=DiszpKrYNg8', label: 'Legacy (≤2.40): list events' },
    {
      method: 'POST',
      path: '/api/enrollments',
      label: 'Legacy (≤2.40): enroll a tracked entity in a program (201 Created)',
      body: JSON.stringify(
        {
          trackedEntityInstance: 'LcRd6Nyaq7T',
          program: 'IpHINAT79UW',
          orgUnit: 'DiszpKrYNg8',
          enrollmentDate: '2024-02-01',
          incidentDate: '2024-02-01',
        },
        null,
        2
      ),
    },
    { method: 'GET', path: '/api/enrollments?ou=DiszpKrYNg8', label: 'Legacy (≤2.40): list enrollments' },
  ],
};
