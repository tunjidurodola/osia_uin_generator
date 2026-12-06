#!/usr/bin/env node
// Independent reference for the pocketOne / OSIA SECTOR identifier profile (O-1).
// node:crypto only. Shares NO code with platform/tokenisation, on purpose: the
// vectors it emits are checked against that implementation, the OSIA reference
// generator profile (P5) and the Kotlin core (K4).
//   node reference.mjs generate > sector-id-v2.json
//   node reference.mjs check sector-id-v2.json
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTUVWXYZ'; // base-36 minus I, L, O
const LIMIT = 256 - (256 % 33);                       // 231: bytes >= LIMIT are rejected, not folded

export const TEST_KEYS = { // PUBLISHED TEST KEYS, never real material
  SECTOR_MASTER_SECRET: 'TEST-ONLY/sector-master/0123456789abcdef',
  RP_PAIRWISE_KEY: 'TEST-ONLY/rp-pairwise/0123456789abcdef',
};

const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
const purposeKey = (master, purpose) => hmac(master, `pocketone:${purpose}`);
const lp = (...f) => Buffer.concat(f.flatMap((s) => { const b = Buffer.from(s, 'utf8'); if (b.length > 0xffff) throw new Error('field too long'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return [l, b]; }));
function hkdfExpand(prk, info, len) { // RFC 5869 §2.3, SHA-256
  let t = Buffer.alloc(0); const out = [];
  for (let i = 1; out.length * 32 < len; i++) { t = hmac(prk, Buffer.concat([t, info, Buffer.from([i])])); out.push(t); }
  return Buffer.concat(out).subarray(0, len);
}
export function check(sig) { // ISO/IEC 7064 MOD 1271-36
  let p = 0; for (const c of sig) p = (p * 36 + BASE36.indexOf(c)) % 1271;
  p = (p * 1296) % 1271; const c = (((1 - p) % 1271) + 1271) % 1271;
  return BASE36[Math.floor(c / 36)] + BASE36[c % 36];
}
const inSubset = (s) => [...s].every((c) => ALPHABET.includes(c));
function toAlphabet(bytes, n) { let s = ''; for (const b of bytes) { if (s.length >= n) break; if (b >= LIMIT) continue; s += ALPHABET[b % 33]; } return s; }

export function sectorV2({ cid, iaid, sector, generation = 1 }, key = TEST_KEYS.SECTOR_MASTER_SECRET) {
  const prk = purposeKey(key, `sector-key:${sector}`);
  for (let salt = 0; salt < 1000; salt++) {
    const sig = toAlphabet(hkdfExpand(prk, lp('myid/sector-id/v2', cid, iaid, sector, String(generation), String(salt)), 26), 13);
    if (sig.length < 13) continue;
    const chk = check(sig); if (inSubset(chk)) return { value: sig + chk, saltCounter: salt };
  }
  throw new Error('unreachable');
}
export function sectorV1({ cid, iaid, sector, generation = 1 }, key = TEST_KEYS.SECTOR_MASTER_SECRET) { // legacy, verify-only
  const prk = purposeKey(key, `sector-key:${sector}`);
  for (let salt = 0; salt < 1000; salt++) {
    const sig = toAlphabet(hkdfExpand(prk, Buffer.from(`${cid}|${iaid}|${sector}|${generation}|${salt}`), 26), 13);
    if (sig.length < 13) continue;
    const chk = check(sig); if (inSubset(chk)) return { value: sig + chk, saltCounter: salt };
  }
  throw new Error('unreachable');
}
export function ppidV2(mc, rp, key = TEST_KEYS.RP_PAIRWISE_KEY) {
  const prk = purposeKey(key, 'rp-pairwise');
  for (let salt = 0; salt < 1000; salt++) {
    const sig = toAlphabet(hkdfExpand(prk, lp('myid/ppid/v2', mc, rp, String(salt)), 26), 13);
    if (sig.length < 13) continue;
    const chk = check(sig); if (inSubset(chk)) return sig + chk;
  }
  throw new Error('unreachable');
}
export function ppidV1(mc, rp, key = TEST_KEYS.RP_PAIRWISE_KEY) { // legacy: '|' info + byte%33 folding
  const prk = purposeKey(key, 'rp-pairwise');
  for (let salt = 0; salt < 1000; salt++) {
    const b = hkdfExpand(prk, Buffer.from(salt === 0 ? `${mc}|${rp}` : `${mc}|${rp}|${salt}`), 13);
    let sig = ''; for (let i = 0; i < 13; i++) sig += ALPHABET[b[i] % 33];
    const chk = check(sig); if (inSubset(chk)) return sig + chk;
  }
  throw new Error('unreachable');
}

const CID = '00112233445566778899aabbccddeeff';
const SECTOR_INPUTS = [
  { cid: CID, iaid: 'NGA0000000001', sector: 'tax', generation: 1 },
  { cid: CID, iaid: 'NGA0000000001', sector: 'tax', generation: 2 },
  { cid: CID, iaid: 'NGA0000000001', sector: 'health', generation: 1 },
  { cid: 'a|b', iaid: 'c', sector: 'tax', generation: 1 },   // boundary-shift pair (P-6):
  { cid: 'a', iaid: 'b|c', sector: 'tax', generation: 1 },   //   v1 collides, v2 must not
];
const PPID_INPUTS = [
  { mc: '11111111-2222-4333-8444-555555555555', rp: '66666666-7777-4888-8999-aaaaaaaaaaaa' },
  { mc: '11111111-2222-4333-8444-555555555555', rp: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' },
  { mc: 'm|x', rp: 'o' }, { mc: 'm', rp: 'x|o' },
];
const CHECK_INPUTS = ['0000000000000', '0123456789ABC', 'ZZZZZZZZZZZZZ', 'K4R7T9X2M5P8W'];

function generate() {
  return {
    profile: 'pocketone-sector-id', version: 2,
    note: 'TEST VECTORS. The keys below are published test keys and protect nothing.',
    keys: TEST_KEYS,
    derivation: {
      v2: 'prk = HMAC-SHA256(master, "pocketone:sector-key:"+sector); info = lp("myid/sector-id/v2", cid, iaid, sector, generation, salt); okm = HKDF-Expand(prk, info, 26); 13 chars by rejection sampling (bytes >= 231 skipped, byte % 33 into 0123456789ABCDEFGHJKMNPQRSTUVWXYZ); value = sig + MOD 1271-36 check; both check chars must be in the alphabet else salt++ ; lp = 2-byte big-endian length || utf8',
      ppid: 'prk = HMAC-SHA256(master, "pocketone:rp-pairwise"); info = lp("myid/ppid/v2", mc_uuid, rp_org_uuid, salt); same mapping and check rule',
    },
    check: CHECK_INPUTS.map((sig) => ({ significant: sig, check: check(sig) })),
    sector: SECTOR_INPUTS.map((i) => ({ input: i, v2: sectorV2(i), v1: sectorV1(i) })),
    ppid: PPID_INPUTS.map((i) => ({ input: i, v2: ppidV2(i.mc, i.rp), v1: ppidV1(i.mc, i.rp) })),
  };
}

function verify(file) {
  const v = JSON.parse(readFileSync(file, 'utf8')); let n = 0;
  const eq = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`MISMATCH ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); n++; };
  v.check.forEach((c) => eq(check(c.significant), c.check, `check ${c.significant}`));
  v.sector.forEach((c) => { eq(sectorV2(c.input), c.v2, 'sector v2'); eq(sectorV1(c.input), c.v1, 'sector v1'); });
  v.ppid.forEach((c) => { eq(ppidV2(c.input.mc, c.input.rp), c.v2, 'ppid v2'); eq(ppidV1(c.input.mc, c.input.rp), c.v1, 'ppid v1'); });
  // Properties the vectors must demonstrate:
  eq(v.sector[3].v1.value, v.sector[4].v1.value, 'v1 collides across the boundary shift');
  if (v.sector[3].v2.value === v.sector[4].v2.value) throw new Error('v2 must not collide'); n++;
  return n;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (process.argv[2] === 'generate') console.log(JSON.stringify(generate(), null, 2));
  else if (process.argv[2] === 'check') console.log(`ok: ${verify(process.argv[3])} vector assertions`);
  else { console.error('usage: reference.mjs generate | check <file>'); process.exit(2); }
}
