import { describe, it, expect } from 'vitest';
import { createSystemServer } from '../src/server.js';
import sunbirdRc from '../src/systems/sunbird-rc/plugin.js';
import { examplePdf } from '../src/systems/shared/attachments.js';

const config = { port: 0 };

describe('sunbird-rc', () => {
  it('creates a registry record with a generated osid (200)', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/Student',
      payload: { name: 'Asha', grade: '5' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.id).toBe('sunbird-rc.registry.create');
    expect(body.responseCode).toBe('OK');
    expect(body.params.status).toBe('SUCCESSFUL');
    const osid = body.result.Student.osid;
    expect(typeof osid).toBe('string');
    const read = await app.inject({ method: 'GET', url: `/api/v1/Student/${osid}` });
    expect(read.json().name).toBe('Asha');
    await app.close();
  });

  it('fetches the seeded Student by osid', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/Student/stu-0001' });
    expect(res.statusCode).toBe(200);
    expect(res.json().osid).toBe('stu-0001');
    await app.close();
  });

  it('issues a credential (201) in the credentialResponse envelope', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'POST',
      url: '/credentials/issue',
      payload: { credential: { credentialSubject: { id: 'did:rcw:123' } }, credentialSchemaId: 'schema-1' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.credential.id.startsWith('did:rcw:')).toBe(true);
    expect(body.credential.credentialSubject.id).toBe('did:rcw:123');
    expect(body.credential.proof.proofPurpose).toBe('assertionMethod');
    expect(body.credentialSchemaId).toBe('schema-1');
    await app.close();
  });

  it('fetches the seeded credential by id, as the verifiable credential itself', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/credentials/did:rcw:cred0001' });
    expect(res.statusCode).toBe(200);
    const vc = res.json();
    expect(vc.id).toBe('did:rcw:cred0001');
    expect(vc.type).toEqual(['VerifiableCredential']);
    expect(vc.credentialSubject.name).toBe('Ravi Kumar');
    await app.close();
  });

  it('downloadCredential: returns a PDF when Accept is application/pdf', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({
      method: 'GET',
      url: '/credentials/did:rcw:cred0001',
      headers: { accept: 'application/pdf' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    // Real PDF bytes (the adaptor base64-encodes them via parseAs: 'base64').
    expect(Buffer.compare(res.rawPayload, examplePdf.bytes())).toBe(0);

    // A missing credential still 404s regardless of Accept.
    const missing = await app.inject({
      method: 'GET',
      url: '/credentials/nope',
      headers: { accept: 'application/pdf' },
    });
    expect(missing.statusCode).toBe(404);
    await app.close();
  });

  it('returns 404 for an unknown registry record', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const res = await app.inject({ method: 'GET', url: '/api/v1/Student/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().responseCode).toBe('ERROR');
    expect(res.json().params.status).toBe('UNSUCCESSFUL');
    await app.close();
  });

  it('searches registry records by filter and lists an entity', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const search = await app.inject({
      method: 'POST',
      url: '/api/v1/Student/search',
      payload: { filters: { grade: { eq: '7' } } },
    });
    expect(search.statusCode).toBe(200);
    expect(search.json().totalCount).toBe(1);
    expect(search.json().data[0].osid).toBe('stu-0002');
    const list = await app.inject({ method: 'GET', url: '/api/v1/Student' });
    expect(list.json().totalCount).toBe(2);
    await app.close();
  });

  it('only offers a credential over OID4VCI once its schema is published', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const id = 'did:schema:mock-proof-of-enrollment';
    const offer = () =>
      app.inject({ method: 'POST', url: '/oid4vc/offer', payload: { credential_configuration_id: id, claims: { name: 'Ravi' } } });
    expect((await offer()).statusCode).toBe(400);
    const pub = await app.inject({ method: 'PUT', url: `/credential-schema/publish/${id}/1.0.0` });
    expect(pub.json().status).toBe('PUBLISHED');
    const meta = await app.inject({ method: 'GET', url: '/.well-known/openid-credential-issuer' });
    expect(Object.keys(meta.json().credential_configurations_supported)).toContain(id);
    const created = await offer();
    expect(created.statusCode).toBe(201);
    expect(created.json().qr_data.startsWith('openid-credential-offer://')).toBe(true);
    await app.close();
  });

  it('verifies a credential it issued and rejects a tampered proof', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const vc = (await app.inject({ method: 'GET', url: '/credentials/did:rcw:cred0001' })).json();
    const good = await app.inject({ method: 'POST', url: '/credentials/verify', payload: { verifiableCredential: vc } });
    expect(good.json().status).toBe('Active');
    expect(good.json().errors).toEqual([]);
    const bad = await app.inject({
      method: 'POST',
      url: '/credentials/verify',
      payload: { verifiableCredential: { ...vc, proof: { ...vc.proof, proofValue: 'zForged' } } },
    });
    expect(bad.json().status).toBe('Revoked');
    expect(bad.json().checks[0].proof).toBeUndefined();
    await app.close();
  });

  it('generates and resolves a DID', async () => {
    const { app } = await createSystemServer(sunbirdRc, config, { logLevel: 'silent' });
    const gen = await app.inject({
      method: 'POST',
      url: '/did/generate',
      payload: [{ alsoKnownAs: ['a@b.example'], services: [], method: 'rcw' }],
    });
    expect(gen.statusCode).toBe(200);
    const did = gen.json()[0].id;
    expect(did.startsWith('did:rcw:')).toBe(true);
    const res = await app.inject({ method: 'GET', url: `/did/resolve/${did}` });
    expect(res.json().alsoKnownAs).toEqual(['a@b.example']);
    await app.close();
  });
});
