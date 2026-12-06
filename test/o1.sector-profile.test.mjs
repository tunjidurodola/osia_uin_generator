// O-1: pocketOne correlation-ID sector profile (proposal P5) and MOD 1271-36 (P1).
import './_test-env.mjs';
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeCheck, verifyCheck, checksumInfo } from '../src/osia/checksum.mjs';
import { generateIdentifier, deriveSectorCidV2 } from '../src/osia/generator.mjs';
import { setSectorSecrets } from '../src/cryptoService.mjs';

const vec = JSON.parse(readFileSync(new URL('./vectors/sector-id-v2.json', import.meta.url), 'utf8'));
const MASTER = vec.keys.SECTOR_MASTER_SECRET;
const CID = '00112233445566778899aabbccddeeff';

describe('ISO7064_MOD1271_36 (proposal P1)', () => {
  it('reproduces the worked example from the proposal', () => {
    assert.equal(computeCheck('ISO7064_MOD1271_36', '7K3QX9P2M4R8T6WZ'), '5W');
    assert.ok(verifyCheck('ISO7064_MOD1271_36', '7K3QX9P2M4R8T6WZ5W'));
    assert.ok(!verifyCheck('ISO7064_MOD1271_36', '7K3QX9P2M4R8T6WZ5X'));
    assert.equal(checksumInfo('ISO7064_MOD1271_36').length, 2);
  });
  it('matches every shared check vector', () => {
    for (const c of vec.check) assert.equal(computeCheck('ISO7064_MOD1271_36', c.significant), c.check);
  });
  it('detects every adjacent transposition and single substitution on a sample', () => {
    const body = '7K3QX9P2M4R8T6WZ'; const full = body + computeCheck('ISO7064_MOD1271_36', body);
    const B = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let i = 0; i < full.length; i++) for (const ch of B) if (ch !== full[i]) assert.ok(!verifyCheck('ISO7064_MOD1271_36', full.slice(0, i) + ch + full.slice(i + 1)));
    for (let i = 0; i < full.length - 1; i++) if (full[i] !== full[i + 1]) assert.ok(!verifyCheck('ISO7064_MOD1271_36', full.slice(0, i) + full[i + 1] + full[i] + full.slice(i + 2)));
  });
});

describe('SECTOR profile CID_HKDF_V2 (proposal P5)', () => {
  before(() => { setSectorSecrets({ tax: MASTER, health: MASTER }); });
  after(() => setSectorSecrets({}));
  const base = { mode: 'SECTOR', sectorProfile: 'CID_HKDF_V2' };

  it('reproduces every shared vector, including the boundary-shift pair that v1 collides on', () => {
    for (const c of vec.sector) {
      const r = deriveSectorCidV2({ cid: c.input.cid, iaid: c.input.iaid, sector: c.input.sector, generation: c.input.generation }, MASTER);
      assert.deepEqual({ value: r.value, saltCounter: r.saltCounter }, c.v2);
    }
    const [a, b] = [vec.sector[3], vec.sector[4]];
    assert.notEqual(a.v2.value, b.v2.value);
  });
  it('generates through the public entry point: 15 chars, MOD 1271-36 valid, 33-char alphabet, sector reported', async () => {
    const r = await generateIdentifier({ ...base, sector: 'tax', correlationId: CID, iaid: 'NGA0000000001' });
    assert.equal(r.uin, vec.sector[0].v2.value);
    assert.equal(r.uin.length, 15);
    assert.match(r.uin, /^[0-9A-HJKMNP-Z]{15}$/);
    assert.ok(verifyCheck('ISO7064_MOD1271_36', r.uin));
    assert.equal(r.checksum, 'ISO7064_MOD1271_36'); assert.equal(r.sector, 'tax'); assert.equal(r.mode, 'SECTOR');
  });
  it('is deterministic, and differs by sector and by generation', async () => {
    const g = (o) => generateIdentifier({ ...base, correlationId: CID, iaid: 'NGA0000000001', sector: 'tax', ...o }).then((r) => r.uin);
    assert.equal(await g({}), await g({}));
    assert.notEqual(await g({}), await g({ sector: 'health' }));
    assert.equal(await g({ generation: 2 }), vec.sector[1].v2.value);
  });
  it('rejects mixing profiles and malformed or conflicting input', async () => {
    const ok = { ...base, sector: 'tax', correlationId: CID, iaid: 'NGA0000000001' };
    const bad = async (o, re) => assert.rejects(generateIdentifier({ ...ok, ...o }), re);
    await bad({ baseUIN: 'ABC123' }, /baseUIN/);
    await bad({ correlationId: 'zz' }, /correlationId/);
    await bad({ correlationId: undefined }, /correlationId/);
    await bad({ iaid: undefined }, /iaid/);
    await bad({ generation: 0 }, /generation/);
    await bad({ generation: 1.5 }, /generation/);
    await bad({ length: 12 }, /length/);
    await bad({ charset: 'NUMERIC' }, /charset/);
    await bad({ checksum: 'LUHN' }, /checksum/);
    await assert.rejects(generateIdentifier({ mode: 'SECTOR', sector: 'tax', baseUIN: 'ABC123', correlationId: CID }), /correlationId/);
    await assert.rejects(generateIdentifier({ mode: 'FOUNDATIONAL', correlationId: CID }), /correlationId/);
    await assert.rejects(generateIdentifier({ mode: 'FOUNDATIONAL', sectorProfile: 'CID_HKDF_V2' }), /sectorProfile/);
  });
  it('the default profile (HMAC_UIN_V1) is untouched', async () => {
    const r = await generateIdentifier({ mode: 'SECTOR', sector: 'tax', baseUIN: 'ABC123DEF456' });
    assert.equal(r.checksum, 'ISO7064_MOD37_2');
    assert.equal((await generateIdentifier({ mode: 'SECTOR', sectorProfile: 'HMAC_UIN_V1', sector: 'tax', baseUIN: 'ABC123DEF456' })).uin, r.uin);
  });
});
