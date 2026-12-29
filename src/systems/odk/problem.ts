/**
 * ODK Central's errors: `{ code, message, details }`, where the whole part of
 * the code is the HTTP status. Codes and wording are the server's
 * (lib/util/problem.js in getodk/central-backend).
 */
export class Problem extends Error {
  constructor(readonly code: number, message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
  get status(): number {
    return Math.floor(this.code);
  }
}

const list = (xs: unknown[]) => xs.join(', ');

export const problem = {
  missingParameter: (field: string) => new Problem(400.2, `Required parameter ${field} missing.`, { field }),
  unexpectedValue: (field: string, value: unknown, reason: string) => new Problem(400.8, `Unexpected ${field} value ${value}; ${reason}`, { field, value, reason }),
  invalidType: (field: string, expected: string) => new Problem(400.11, `Invalid input data type: expected (${field}) to be (${expected})`, { field, expected }),
  badFilter: (reason: string) => new Problem(400.18, `The OData filter expression you provided could not be parsed: ${reason}`, { reason }),
  passwordTooShort: () => new Problem(400.21, 'The password or passphrase provided does not meet the required length.'),
  propertyNotFound: (property: string) => new Problem(400.23, `Could not find a property named '${property}'`, { property }),
  invalidEntity: (reason: string) => new Problem(400.28, `The entity is invalid. ${reason}`, { reason }),
  unexpectedAttributes: (expected: string[], actual: string[]) =>
    new Problem(400.31, `Expected parameters: (${list(expected)}). Got (${list(actual)}).`, { expected, actual }),
  invalidSkiptoken: () => new Problem(400.35, 'Invalid $skiptoken'),
  notFound: () => new Problem(404.1, 'Could not find the resource you were looking for.'),
  entityUpdateFailed: () => new Problem(404.12, 'Could not update all entities. Please check that each entity exists in this dataset and has not been deleted.'),
  notAccepting: () => new Problem(409.2, 'This form is not currently accepting submissions. Please talk to your program staff if this is unexpected.'),
  notUnique: (fields: string[], values: unknown[]) =>
    new Problem(409.3, `A resource already exists with ${fields} value(s) of ${values}.`, { fields, values }),
  versionConflict: (current: string, provided?: string) =>
    new Problem(
      409.15,
      `Current version of the Entity is '${current}' and you provided '${provided}'. Please correct the version number or pass '?force=true' in the URL to forcefully update the Entity.`,
      { current, provided }
    ),
  submissionDeleted: () => new Problem(409.18, 'This submission has been deleted. You may not resubmit it.'),
  entityDeleted: (entityUuids: string[]) =>
    new Problem(409.19, `The following UUID(s) cannot be used because they are associated with deleted Entities: (${list(entityUuids)}).`, { entityUuids }),
  unsupportedField: (text: string) => new Problem(501.5, `The given OData filter expression references fields not supported by this server: ${text}`, { text }),
};
