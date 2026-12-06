import type { SystemGuide } from '../types.js';

/**
 * Sandbox guide for the sunbird-rc system. Registry records live under
 * /api/v1/<entity> and carry an `osid`; verifiable credentials are issued at
 * /credentials/issue and identified by a `did:rcw:` id. getStudent / getCred
 * target the seeded records; the schema examples target the seeded draft
 * schema, and createOffer needs it published first (publishSchema).
 */
export const guide: SystemGuide = {
  title: 'Sunbird RC',
  docs: 'https://docs.openfn.org/adaptors/packages/sunbird-rc-docs',
  blurb:
    'Sunbird Registry & Credentialing. The adaptor exposes generic REST verbs (get / post / put / del) over registry entities under /api/v1/<entity>, plus credentialing helpers (issueCredential / getCredential). Registry records carry an osid; issued credentials get a did:rcw: id.',
  auth: 'API key (Bearer token, optional)',
  examples: [
    {
      id: 'createStudent',
      method: 'POST',
      path: '/api/v1/Student',
      label: 'Create a Student registry record',
      body: JSON.stringify({ name: 'Asha', grade: '5' }, null, 2),
    },
    {
      id: 'getStudent',
      method: 'GET',
      path: '/api/v1/Student/stu-0001',
      label: 'Fetch a Student by osid',
    },
    {
      id: 'updateStudent',
      method: 'PUT',
      path: '/api/v1/Student/stu-0002',
      label: 'Replace a Student record',
      body: JSON.stringify({ name: 'Meera Nair', grade: '8' }, null, 2),
    },
    {
      id: 'deleteStudent',
      method: 'DELETE',
      path: '/api/v1/Student/stu-0002',
      label: 'Delete a Student record',
    },
    {
      id: 'issue',
      method: 'POST',
      path: '/credentials/issue',
      label: 'Issue a verifiable credential',
      body: JSON.stringify(
        { credential: { credentialSubject: { id: 'did:rcw:123' } }, credentialSchemaId: 'schema-1' },
        null,
        2
      ),
    },
    {
      id: 'getCred',
      method: 'GET',
      path: '/credentials/did:rcw:cred0001',
      label: 'Fetch a credential by id',
    },
    {
      id: 'listStudents',
      method: 'GET',
      path: '/api/v1/Student',
      label: 'List Student registry records',
    },
    {
      id: 'searchStudents',
      method: 'POST',
      path: '/api/v1/Student/search',
      label: 'Search Students by grade',
      body: JSON.stringify({ filters: { grade: { eq: '6' } }, limit: 20, offset: 0 }, null, 2),
    },
    {
      id: 'listSchemas',
      method: 'GET',
      path: '/credential-schema?tags=education',
      label: 'List credential schemas tagged education',
    },
    {
      id: 'createSchema',
      method: 'POST',
      path: '/credential-schema',
      label: 'Create a credential schema',
      body: JSON.stringify({
          schema: {
            id: 'did:schema:mock-proof-of-attendance',
            name: 'ProofOfAttendance',
            version: '1.0.0',
            author: 'did:rcw:mock-issuer',
            schema: {
              $schema: 'https://json-schema.org/draft/2019-09/schema',
              type: 'object',
              properties: { name: { type: 'string' }, event: { type: 'string' } },
              required: ['name', 'event'],
            },
          },
          tags: ['attendance'],
          status: 'DRAFT',
        }, null, 2),
    },
    {
      id: 'getSchemaVersion',
      method: 'GET',
      path: '/credential-schema/did:schema:mock-proof-of-enrollment/1.0.0',
      label: 'Fetch one version of a credential schema',
    },
    {
      id: 'publishSchema',
      method: 'PUT',
      path: '/credential-schema/publish/did:schema:mock-proof-of-enrollment/1.0.0',
      label: 'Publish a draft credential schema',
    },
    {
      id: 'deprecateSchema',
      method: 'PUT',
      path: '/credential-schema/deprecate/did:schema:mock-proof-of-attendance/1.0.0',
      label: 'Deprecate a credential schema version',
    },
    {
      id: 'listCredsByTag',
      method: 'GET',
      path: '/credentials?tags=education',
      label: 'List issued credentials tagged education',
    },
    {
      id: 'verifyCred',
      method: 'POST',
      path: '/credentials/verify',
      label: 'Verify a verifiable credential',
      body: JSON.stringify({
          verifiableCredential: {
            '@context': ['https://www.w3.org/2018/credentials/v1'],
            id: 'did:rcw:cred0001',
            type: ['VerifiableCredential'],
            issuer: { id: 'did:rcw:mock-issuer' },
            credentialSubject: { id: 'did:rcw:cred0001', name: 'Ravi Kumar', grade: '6' },
            proof: {
              type: 'Ed25519Signature2020',
              proofPurpose: 'assertionMethod',
              verificationMethod: 'did:rcw:mock-issuer#key-0',
              proofValue: 'z3FXQjecWufY46yg5abdVZsXqLhxhueuSoZgNSizfN1L5o8dvcAJ9Q',
            },
          },
        }, null, 2),
    },
    {
      id: 'generateDid',
      method: 'POST',
      path: '/did/generate',
      label: 'Generate a DID for a learner',
      body: JSON.stringify([{ alsoKnownAs: ['ravi.kumar@school.example'], services: [], method: 'rcw' }], null, 2),
    },
    {
      id: 'resolveDid',
      method: 'GET',
      path: '/did/resolve/did:rcw:mock-issuer',
      label: 'Resolve the issuer DID document',
    },
    {
      id: 'health',
      method: 'GET',
      path: '/health',
      label: 'Check service health',
    },
    {
      id: 'issuerMetadata',
      method: 'GET',
      path: '/.well-known/openid-credential-issuer',
      label: 'Read the OID4VCI issuer metadata',
    },
    {
      id: 'createOffer',
      method: 'POST',
      path: '/oid4vc/offer',
      label: 'Create an OID4VCI credential offer for a wallet',
      body: JSON.stringify({
          credential_configuration_id: 'did:schema:mock-proof-of-enrollment',
          claims: { name: 'Ravi Kumar', grade: '6', school: 'Govt. School Bengaluru' },
        }, null, 2),
    },
  ],
};
