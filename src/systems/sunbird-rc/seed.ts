import type { DataStore } from '../../store.js';
import type { SystemConfig } from '../types.js';

/**
 * Sunbird RC seed. One Student registry record (fixed osid) and one issued
 * credential (fixed did) so the by-id lookups return data on first boot, plus a
 * draft credential schema and the issuer's DID document. The guide's examples
 * target these ids.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

/** Fixed seed osid, referenced by the guide's getStudent example. */
export const SEED_OSID = 'stu-0001';
/** Fixed seed credential id, referenced by the guide's getCred example. */
export const SEED_CRED_ID = 'did:rcw:cred0001';
/** The mock registry's issuer DID — every credential it signs claims this issuer. */
export const ISSUER_DID = 'did:rcw:mock-issuer';

/** Fixed seed credential schema (id + version), referenced by the guide's schema examples. */
export const SEED_SCHEMA_ID = 'did:schema:mock-proof-of-enrollment';
export const SEED_SCHEMA_VERSION = '1.0.0';

/**
 * A stored credential-schema version as the credential-schema service formats
 * it (SchemaService.formatResponse): the W3C schema document plus tags,
 * lifecycle status and audit fields.
 */
export function buildSchema(opts: {
  id: string;
  version: string;
  name: string;
  schema: Record<string, any>;
  tags?: string[];
  status?: string;
  author?: string;
  at?: string;
}): Record<string, any> {
  const at = opts.at ?? nowIso();
  return {
    schema: {
      type: 'https://w3c-ccg.github.io/vc-json-schemas/',
      id: opts.id,
      version: opts.version,
      name: opts.name,
      author: opts.author ?? ISSUER_DID,
      authored: at,
      schema: opts.schema,
      proof: null,
    },
    tags: opts.tags ?? [],
    status: opts.status ?? 'DRAFT',
    createdAt: at,
    updatedAt: at,
    createdBy: ISSUER_DID,
    updatedBy: ISSUER_DID,
  };
}

/** A DID document as the identity service stores and resolves it. */
export function buildDidDoc(id: string, alsoKnownAs: string[] = [], service: any[] = []): Record<string, any> {
  return {
    id,
    alsoKnownAs,
    service,
    verificationMethod: {
      id: 'key-0',
      type: 'Ed25519VerificationKey2020',
      controller: id,
      publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: 'mJvJZ6tDCS2-9Hgg3qhJ3e3KFTCQUXbsOMXTFKfhZ4k' },
    },
    authentication: 'key-0',
  };
}

export interface BuildCredentialOpts {
  id: string;
  credentialSubject: Record<string, any>;
  credentialSchemaId?: string | null;
  tags?: string[];
  createdAt?: string;
}

/**
 * A Sunbird-RC `credentialResponse`: the signed verifiable credential plus the
 * registry's own bookkeeping. `POST /credentials/issue` returns this (201) and
 * `GET /credentials/{id}` returns the `credential` inside it, so both come from
 * one builder. The VC carries the W3C fields a real issuance returns — context,
 * id, type, issuer, issuanceDate, credentialSubject and a proof.
 */
export function buildCredential(opts: BuildCredentialOpts): Record<string, any> {
  const createdAt = opts.createdAt ?? nowIso();
  return {
    credential: {
      '@context': ['https://www.w3.org/2018/credentials/v1'],
      id: opts.id,
      type: ['VerifiableCredential'],
      issuer: { id: ISSUER_DID },
      issuanceDate: createdAt,
      credentialSubject: opts.credentialSubject,
      proof: {
        type: 'Ed25519Signature2020',
        created: createdAt,
        proofPurpose: 'assertionMethod',
        verificationMethod: `${ISSUER_DID}#key-0`,
        proofValue: 'z3FXQjecWufY46yg5abdVZsXqLhxhueuSoZgNSizfN1L5o8dvcAJ9Q',
      },
    },
    credentialSchemaId: opts.credentialSchemaId ?? null,
    tags: opts.tags ?? [],
    createdAt,
    updatedAt: createdAt,
    createdBy: ISSUER_DID,
    updatedBy: ISSUER_DID,
  };
}

export function seed(store: DataStore, _config: SystemConfig): void {
  const students = [
    {
      id: SEED_OSID,
      osid: SEED_OSID,
      name: 'Ravi Kumar',
      grade: '6',
      createdAt: nowIso(),
    },
    // Target of the guide's update / delete examples, so stu-0001 stays readable.
    {
      id: 'stu-0002',
      osid: 'stu-0002',
      name: 'Meera Nair',
      grade: '7',
      createdAt: nowIso(),
    },
  ];
  for (const s of students) store.create('Student', s.osid, s);

  const credentials = [
    buildCredential({
      id: SEED_CRED_ID,
      credentialSubject: { id: SEED_CRED_ID, name: 'Ravi Kumar', grade: '6' },
      credentialSchemaId: 'schema-1',
      tags: ['education'],
    }),
  ];
  // Keyed by the credential's own did — the id getCredential / downloadCredential take.
  for (const c of credentials) store.create('credentials', c.credential.id, c);

  // Credential schemas, keyed `<id>@<version>` (the service's id_version key).
  const schemas = [
    buildSchema({
      id: SEED_SCHEMA_ID,
      version: SEED_SCHEMA_VERSION,
      name: 'ProofOfEnrollment',
      tags: ['education', 'enrollment'],
      status: 'DRAFT',
      schema: {
        $schema: 'https://json-schema.org/draft/2019-09/schema',
        type: 'object',
        properties: {
          name: { type: 'string' },
          grade: { type: 'string' },
          school: { type: 'string' },
        },
        required: ['name', 'grade'],
      },
    }),
  ];
  for (const sc of schemas) store.create('schemas', `${sc.schema.id}@${sc.schema.version}`, sc);

  // The issuer's own DID document, so /did/resolve has something to answer.
  store.create('dids', ISSUER_DID, buildDidDoc(ISSUER_DID, ['issuer@school.example']));
}
