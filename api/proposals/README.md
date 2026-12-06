# Proposed OSIA UIN Interface 2.1 extensions

[`uin-2.1-extensions.yaml`](uin-2.1-extensions.yaml) proposes five backward-compatible additions to the
OSIA UIN Interface 2.0.0 ([`../uin.yaml`](../uin.yaml)). They are proposals for discussion with the OSIA
Technical Authority: nothing here is implemented, and no 2.0.0 operation or schema changes.

Lint: `npx -y @redocly/cli@2 lint api/proposals/uin-2.1-extensions.yaml`. The file is valid, with two
intentional `no-unused-components` warnings: P1 amends the existing `ChecksumAlgorithm` component and P5
adds properties to the existing `GenerateRequest` (as `SectorProfileExtension`). 2.0.0 operations reference
both, so neither has a new path in this file.

## P1: `ISO7064_MOD1271_36` check characters

**Gap.** The 2.0.0 default, `ISO7064_MOD37_2`, produces one check character from `0-9`, `A-Z` or `*`.
About one identifier in 37 therefore ends in `*`. In USSD, `*` is the field separator, as in Nigeria's
`*346*3#` virtual-NIN service, so such an identifier cannot be keyed into a USSD string. It also needs
escaping in some barcode symbologies and is awkward to read aloud. `ISO7064_MOD97_10` stays within digits
but needs a numeric body.

**Proposal.** Add the ISO/IEC 7064 pure system MOD 1271-36. It appends two check characters from
`0-9`, `A-Z`. The complete string, read as a base-36 integer, is congruent to 1 modulo 1271.

**Worked example (verified).** Body `7K3QX9P2M4R8T6WZ` → check `5W` → `7K3QX9P2M4R8T6WZ5W`. For this
value, all 630 single-character substitutions and all 17 adjacent transpositions are detected
(checked exhaustively in Python and cross-checked in Node.js).

**Compatibility.** A new enum value; the default does not change. Interacts with `charset`: the check
characters can fall outside a body charset with ambiguous characters excluded, so implementations should
re-draw the body, as they already do for `ISO7064_MOD37_2`.

## P2: `GET /v1/keys`

**Gap.** `outputFormat: JWT` returns a signed JWT that carries its own public key in the `jwk` header. A
relying party can check integrity but not authenticity: any key in the header verifies. 2.0.0 leaves key
distribution out of band. If no signing key is configured, the reference implementation signs with a key
generated at start-up, so earlier JWTs stop verifying after every restart.

**Proposal.** Publish a JWKS (RFC 7517); `kid` in every JWT header must resolve in it; retired keys stay
listed until the last JWT they signed expires; `503` when no signing key is configured. Relying parties
should pin the JWKS URL per issuer and ignore the `jwk` header for trust decisions.

## P3: `POST /v1/formats/{code}/preview`

**Gap.** `/v1` can create, update and delete display formats but cannot show their effect before a
change goes live. The unversioned `POST /formats/preview` route in `src/app.mjs` already does this
outside the OSIA interface.

**Proposal.** A side-effect-free preview of either the registered format or a candidate
`FormatConfigUpdate`, under `uin.metadata`. `persisted` is always `false`.

## P4: `POST /v1/sector-tokens/match`

**Gap.** A sector can obtain its sector token through `POST /v1/generate` (`mode: SECTOR`), but it cannot
ask the UIN authority to confirm a binding it already holds, for example while reconciling a legacy
register, without being handed the token again.

**Proposal.** Re-derive and compare in constant time; return only `match: true|false`.

**Security.** This is a linkage oracle, so the proposal makes four mitigations normative: a dedicated scope
(`uin.sector.match`); the caller may only query its own sector; every call is audited; per-caller rate
limiting. Without these, one sector could test UINs against another sector's tokens and undo sector
unlinkability.

## P5: `CID_HKDF_V2` SECTOR profile

**Gap.** 2.0.0 derives a sector token from the foundational UIN (`baseUIN`). Anyone who holds a sector key
and a list of UINs can therefore recompute every token and relink a population across sectors. The
derivation also joins its inputs with a delimiter, so the encoding is only unambiguous because today's
inputs happen not to contain it.

**Proposal.** Add an opt-in profile, `sectorProfile: CID_HKDF_V2`, that derives the token from a random
128-bit correlation identifier (cID) held in a register separate from the foundational one. The
foundational UIN never enters the derivation, so a sector key plus a UIN list is not enough: the
correlation register is needed too, and compromising either alone relinks nothing. The HKDF input is
length-prefixed and domain-labelled, characters are drawn by rejection sampling over the 33-character
alphabet that excludes `I`, `L` and `O`, and the value carries `ISO7064_MOD1271_36` (P1), giving a fixed
15-character identifier. Rotation is a `generation` counter: a new generation yields a new, unlinked value
and leaves the old one valid until retired.

**Compatibility.** Additive. `sectorProfile` defaults to `HMAC_UIN_V1`, which is the 2.0.0 behaviour
unchanged, and `correlationId`, `iaid` and `generation` are rejected unless the new profile is selected.
Mixing profiles (`baseUIN` with `CID_HKDF_V2`) is a 400. The profile depends on P1.

**Security.** As with 2.0.0, SECTOR derivation requires an authenticated caller. `correlationId` and
`iaid` are inputs only; they are never logged or returned. The cID must be drawn from a CSPRNG and stored
only on the sectoral side, and the foundational side should hold it sealed (deterministic AEAD) so the
two registers cannot be joined without the sealing key.

**Verification.** `p5/sector-id-v2.json` holds known-answer vectors (check characters, sector tokens and
a boundary-shift pair that the delimiter-joined encoding maps to the same value and this encoding does
not). `p5/reference.mjs` is an independent reference implementation using only `node:crypto`:
`node p5/reference.mjs check p5/sector-id-v2.json`. The keys in the vectors are published test keys.

## Out of scope

The proposals do not touch identifier generation, entropy sources or key storage. They also leave the
default sector derivation (`HMAC_UIN_V1`) unchanged, and do not specify how sector keys or the
correlation register are provisioned.
