/**
 * S-1 / S-2 security regression tests.
 *
 * S-1: outside development/test, sector secrets must be explicitly provisioned
 *      and strong; the public dev fallback must never be used.
 * S-2: the unversioned API is gone; /v1 enforces authentication except for an
 *      explicit public-operation allowlist, and SECTOR derivation is never
 *      anonymous (it is a linkage oracle).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

const SAVED = { ...process.env };
function withEnv(vars, fn) {
  const prev = { ...process.env };
  for (const k of Object.keys(process.env)) if (k.startsWith('SECTOR_SECRET_')) delete process.env[k];
  // Config-affecting variables a deployment shell may carry: start each case clean.
  for (const k of ['UIN_CORS_ORIGIN', 'UIN_ENABLE_CORS', 'UIN_SUPPORTED_SECTORS']) delete process.env[k];
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  try { return fn(); } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, prev);
  }
}

const { loadConfig, validateConfig } = await import('../src/config.mjs');
const STRONG = 'k'.repeat(43);

describe('S-1 sector secrets fail closed', () => {
  test('production without SECTOR_SECRET_* does not fall back to dev secrets', () => {
    withEnv({ NODE_ENV: 'production' }, () => {
      assert.throws(() => validateConfig(loadConfig()), /sector secret/i);
    });
  });

  test('unset NODE_ENV is treated as production (no dev fallback)', () => {
    withEnv({ NODE_ENV: undefined }, () => {
      assert.throws(() => validateConfig(loadConfig()), /sector secret/i);
    });
  });

  test('production rejects a secret shorter than 32 bytes', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: 'too-short' }, () => {
      assert.throws(() => loadConfig(), /SECTOR_SECRET_HEALTH.*32/);
    });
  });

  test('production rejects the published dev secret even though it is long', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: 'dev-secret-health-DO-NOT-USE-IN-PRODUCTION' }, () => {
      assert.throws(() => loadConfig(), /SECTOR_SECRET_HEALTH/);
    });
  });

  test('production accepts strong secrets and uses only those', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: STRONG }, () => {
      const c = loadConfig();
      validateConfig(c);
      assert.deepEqual(Object.keys(c.sectorSecrets), ['health']);
      assert.equal(c.sectorSecrets.health, STRONG);
    });
  });

  test('test/development keep the dev fallback for local use', () => {
    withEnv({ NODE_ENV: 'test' }, () => {
      const c = loadConfig();
      assert.ok(Object.keys(c.sectorSecrets).length > 0);
    });
  });
});

describe('H3 CORS is an explicit allowlist outside dev/test', () => {
  test('production rejects a wildcard origin at startup', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: STRONG, UIN_CORS_ORIGIN: '*' }, () => {
      assert.throws(() => validateConfig(loadConfig()), /UIN_CORS_ORIGIN/);
    });
  });

  test('production default: CORS disabled', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: STRONG }, () => {
      const c = loadConfig();
      validateConfig(c);
      assert.deepEqual(c.corsOrigins, []);
    });
  });

  test('explicit origins are parsed and trailing slashes removed', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: STRONG, UIN_CORS_ORIGIN: 'https://a.example/, https://b.example' }, () => {
      assert.deepEqual(loadConfig().corsOrigins, ['https://a.example', 'https://b.example']);
    });
  });

  test('a non-origin value is rejected', () => {
    withEnv({ NODE_ENV: 'production', SECTOR_SECRET_HEALTH: STRONG, UIN_CORS_ORIGIN: 'https://a.example/path' }, () => {
      assert.throws(() => validateConfig(loadConfig()), /UIN_CORS_ORIGIN/);
    });
  });
});

describe('S-2 authentication and route surface (HTTP)', () => {
  let server, base, token;
  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.UIN_RATE_LIMIT_MAX = '1000000';
    process.env.UIN_GENERATE_RATE_LIMIT_MAX = '1000000';
    process.env.OSIA_JWT_SECRET = 'security-test-secret-0123456789abcdefgh';
    delete process.env.OSIA_JWT_ISSUER; delete process.env.OSIA_JWT_AUDIENCE;
    delete process.env.OSIA_JWT_JWKS_URL; delete process.env.OSIA_JWT_PUBLIC_KEY;
    const { SignJWT } = await import('jose');
    token = (scope) => new SignJWT({ scope }).setProtectedHeader({ alg: 'HS256' }).setSubject('security-test')
      .setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(process.env.OSIA_JWT_SECRET));
    const { default: app } = await import('../src/app.mjs');
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    server?.close();
    // /health opens a pooled DB connection when a database is reachable; close
    // it or the test process never exits.
    const { closeDb } = await import('../src/db.mjs');
    await closeDb();
    Object.assign(process.env, SAVED);
  });

  const txn = 'transactionId=security-test-0001';
  const call = async (method, path, { body, auth } = {}) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth) headers.authorization = `Bearer ${auth}`;
    const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const sectorReq = { mode: 'SECTOR', sector: 'health', baseUIN: 'SYNTHETIC0000TEST01' };

  for (const [method, path] of [
    ['POST', '/pool/revoke'], ['POST', '/pool/retire'], ['POST', '/pool/assign'], ['POST', '/pool/preassign'],
    ['DELETE', '/formats/1'], ['PUT', '/formats/1'], ['POST', '/formats'], ['POST', '/formats/preview'],
    ['POST', '/generate'], ['POST', '/batch'], ['POST', '/validate'], ['POST', '/hash/uin'], ['POST', '/hash/uin/verify'],
    ['POST', '/uin/pre-generate'], ['GET', '/uin/ABC'], ['GET', '/uin/ABC/audit'], ['GET', '/pool/stats'],
    ['GET', '/pool/peek'], ['GET', '/crypto/status'], ['GET', '/modes'], ['GET', '/sectors'], ['GET', '/formats'],
  ]) {
    test(`unversioned ${method} ${path} is gone (404)`, async () => {
      const r = await call(method, path, { body: method === 'GET' || method === 'DELETE' ? undefined : { uin: 'X' } });
      assert.equal(r.status, 404);
    });
  }

  test('GET /health stays available for liveness and discloses no configuration', async () => {
    const r = await call('GET', '/health');
    assert.equal(r.status, 200);
    assert.equal(r.body.config, undefined);
  });

  test('required mode: anonymous call to a non-public operation → 401', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    process.env.OSIA_PUBLIC_OPERATIONS = 'getModes generate';
    const r = await call('GET', `/v1/pool/stats?${txn}`);
    assert.equal(r.status, 401);
  });

  test('required mode: anonymous call to a public operation → 200', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    process.env.OSIA_PUBLIC_OPERATIONS = 'getModes generate';
    const r = await call('GET', `/v1/modes?${txn}`);
    assert.equal(r.status, 200);
  });

  test('required mode, empty allowlist: everything needs a token', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    delete process.env.OSIA_PUBLIC_OPERATIONS;
    const r = await call('GET', `/v1/modes?${txn}`);
    assert.equal(r.status, 401);
  });

  test('anonymous SECTOR derivation is refused even when generate is public', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    process.env.OSIA_PUBLIC_OPERATIONS = 'generate';
    const r = await call('POST', `/v1/generate?${txn}`, { body: sectorReq });
    assert.equal(r.status, 401);
  });

  test('anonymous SECTOR derivation is refused in optional mode too', async () => {
    process.env.OSIA_AUTH_MODE = 'optional';
    const r = await call('POST', `/v1/generate?${txn}`, { body: sectorReq });
    assert.equal(r.status, 401);
  });

  test('anonymous non-SECTOR generation on a public operation still works', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    process.env.OSIA_PUBLIC_OPERATIONS = 'generate';
    const r = await call('POST', `/v1/generate?${txn}`, { body: { mode: 'FOUNDATIONAL' } });
    assert.equal(r.status, 200);
    assert.match(r.body.uin, /^[0-9A-Z*]+$/);
  });

  test('authenticated SECTOR derivation with uin.generate succeeds and is deterministic', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    process.env.OSIA_PUBLIC_OPERATIONS = 'generate';
    const t = await token('uin.generate');
    const a = await call('POST', `/v1/generate?${txn}`, { body: sectorReq, auth: t });
    const b = await call('POST', `/v1/generate?${txn}`, { body: sectorReq, auth: t });
    assert.equal(a.status, 200);
    assert.equal(a.body.uin, b.body.uin);
  });

  test('CORS: allowed origin reflected with Vary; other origins get no ACAO', async () => {
    const { resetConfig } = await import('../src/config.mjs');
    process.env.UIN_CORS_ORIGIN = 'https://allowed.example';
    resetConfig();
    try {
      const ok = await fetch(`${base}/health`, { headers: { origin: 'https://allowed.example' } });
      assert.equal(ok.headers.get('access-control-allow-origin'), 'https://allowed.example');
      assert.match(ok.headers.get('vary') || '', /Origin/i);
      const bad = await fetch(`${base}/health`, { headers: { origin: 'https://evil.example' } });
      assert.equal(bad.headers.get('access-control-allow-origin'), null);
      const pre = await fetch(`${base}/v1/modes?${txn}`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET' } });
      assert.equal(pre.headers.get('access-control-allow-origin'), null);
    } finally {
      delete process.env.UIN_CORS_ORIGIN;
      resetConfig();
    }
  });

  test('a token without the operation scope is rejected (403)', async () => {
    process.env.OSIA_AUTH_MODE = 'required';
    const r = await call('GET', `/v1/pool/stats?${txn}`, { auth: await token('uin.metadata') });
    assert.equal(r.status, 403);
  });
});

describe('U4 persistent JWT signing key', () => {
  test('an escaped single-line PKCS#8 key is used (kid = its thumbprint), stable across signer resets', async () => {
    const crypto = await import('node:crypto');
    const { calculateJwkThumbprint, exportJWK, decodeProtectedHeader } = await import('jose');
    const { toJwt, resetSigner } = await import('../src/osia/representation.mjs');
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const expected = await calculateJwkThumbprint(await exportJWK(publicKey));
    const prev = process.env.OSIA_SIGNING_KEY;
    process.env.OSIA_SIGNING_KEY = pem.trim().replace(/\n/g, '\\n');
    // Node 24 deprecates KeyObject.from() on a non-extractable CryptoKey (DEP0204);
    // the warning fires once per process, so listen before the first signing.
    const warnings = [];
    const onWarn = (w) => warnings.push(w.code);
    process.on('warning', onWarn);
    try {
      const r = { uin: 'TESTUIN0001', mode: 'RANDOM', issuedAt: new Date().toISOString(), issuer: 'https://issuer.test', infiniteLifetime: true };
      resetSigner();
      const a = decodeProtectedHeader(await toJwt(r, 'txn-u4-1'));
      resetSigner();
      const b = decodeProtectedHeader(await toJwt(r, 'txn-u4-2'));
      assert.equal(a.kid, expected);
      assert.equal(b.kid, expected);
      assert.equal(a.alg, 'ES256');
      await new Promise((res) => setImmediate(res));
      assert.ok(!warnings.includes('DEP0204'), 'signer must not pass a non-extractable CryptoKey to KeyObject.from');
    } finally {
      process.off('warning', onWarn);
      if (prev === undefined) delete process.env.OSIA_SIGNING_KEY; else process.env.OSIA_SIGNING_KEY = prev;
      resetSigner();
    }
  });
});
