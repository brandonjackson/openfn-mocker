/** FHIR errors: every failure is answered with an OperationOutcome. */

export function operationOutcome(severity: string, code: string, diagnostics: string): Record<string, any> {
  return { resourceType: 'OperationOutcome', issue: [{ severity, code, diagnostics }] };
}

/** Thrown by handlers; the plugin answers `status` with an OperationOutcome. */
export class FhirError extends Error {
  constructor(
    readonly status: number,
    /** An issue-type code: not-found, deleted, invalid, conflict, ... */
    readonly code: string,
    message: string
  ) {
    super(message);
  }

  outcome(): Record<string, any> {
    return operationOutcome('error', this.code, this.message);
  }
}
