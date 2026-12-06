# OSIA UIN Interface: endpoint reconciliation

This document reconciles three things:

1. **The SIA draft**: `api/uin.yaml` as first committed by the OSIA Technical Authority
   (`ef1be35`, 2026-07-29, "Create OpenAPI file and add skeleton of new services").
2. **The 2.0.0 specification**: `api/uin.yaml` at the head of this branch.
3. **The reference implementation**: `src/osia/router.mjs` and `src/app.mjs`.

Every table below is generated from those files, not written by hand. Re-run the checks in
[Reproducing this reconciliation](#reproducing-this-reconciliation) after any change.

## Summary

| | SIA draft (`ef1be35`) | 2.0.0 specification | Implementation |
|---|---|---|---|
| OpenAPI version | 3.0.0 | 3.0.0 | — |
| Operations | 5 | 23 (5 draft + 18 extensions) | 23 of 23, `operationId`s identical |
| Component schemas | 9 | 33 | request bodies validated against the spec at runtime (Ajv) |
| Security scheme | `BearerAuth` (JWT) | `BearerAuth` (JWT), 5 scopes | `src/osia/auth.mjs` |
| Mandatory `transactionId` | yes | yes | yes (`400` when absent) |

All five draft operations are retained with their paths, methods, `operationId`s and scopes unchanged.
Nothing the draft defined has been removed.

## Operation inventory

"State change" means the operation writes to the UIN pool, its audit trail or the format registry.

| # | Method | Path | operationId | Scope | Origin | State change | Implemented at |
|---|---|---|---|---|---|---|---|
| 1 | GET | `/v1/health` | `getHealth` | `uin.metadata` | 2.0.0 extension | no | `src/osia/router.mjs:157` |
| 2 | GET | `/v1/crypto/status` | `getCryptoStatus` | `uin.metadata` | 2.0.0 extension | no | `src/osia/router.mjs:171` |
| 3 | GET | `/v1/modes` | `getModes` | `uin.metadata` | SIA draft (ef1be35) | no | `src/osia/router.mjs:173` |
| 4 | GET | `/v1/sectors` | `getSectors` | `uin.metadata` | SIA draft (ef1be35) | no | `src/osia/router.mjs:175` |
| 5 | POST | `/v1/uin` | `generateUIN` | `uin.generate` | SIA draft (ef1be35) | no | `src/osia/router.mjs:183` |
| 6 | POST | `/v1/generate` | `generate` | `uin.generate` | SIA draft (ef1be35) | no | `src/osia/router.mjs:188` |
| 7 | POST | `/v1/batch` | `generateBatch` | `uin.generate` | 2.0.0 extension | no | `src/osia/router.mjs:194` |
| 8 | POST | `/v1/validate` | `validate` | `uin.use` | SIA draft (ef1be35) | no | `src/osia/router.mjs:211` |
| 9 | GET | `/v1/pool/stats` | `getPoolStats` | `uin.pool` | 2.0.0 extension | no | `src/osia/router.mjs:214` |
| 10 | GET | `/v1/pool/peek` | `peekPool` | `uin.pool` | 2.0.0 extension | no | `src/osia/router.mjs:215` |
| 11 | POST | `/v1/uin/pre-generate` | `preGenerateUins` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:217` |
| 12 | POST | `/v1/uin/claim` | `claimUin` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:218` |
| 13 | POST | `/v1/uin/assign` | `assignUin` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:219` |
| 14 | POST | `/v1/uin/release` | `releaseUin` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:220` |
| 15 | POST | `/v1/uin/status` | `updateUinStatus` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:221` |
| 16 | POST | `/v1/uin/cleanup-preassigned` | `cleanupPreassignedUins` | `uin.pool` | 2.0.0 extension | yes | `src/osia/router.mjs:222` |
| 17 | GET | `/v1/uin/{uin}` | `getUin` | `uin.use` | 2.0.0 extension | no | `src/osia/router.mjs:223` |
| 18 | GET | `/v1/uin/{uin}/audit` | `getUinAudit` | `uin.use` | 2.0.0 extension | no | `src/osia/router.mjs:224` |
| 19 | GET | `/v1/formats` | `listFormats` | `uin.metadata` | 2.0.0 extension | no | `src/osia/router.mjs:227` |
| 20 | POST | `/v1/formats` | `createFormat` | `uin.formats` | 2.0.0 extension | yes | `src/osia/router.mjs:228` |
| 21 | GET | `/v1/formats/{code}` | `getFormat` | `uin.metadata` | 2.0.0 extension | no | `src/osia/router.mjs:229` |
| 22 | PUT | `/v1/formats/{code}` | `updateFormat` | `uin.formats` | 2.0.0 extension | yes | `src/osia/router.mjs:230` |
| 23 | DELETE | `/v1/formats/{code}` | `deleteFormat` | `uin.formats` | 2.0.0 extension | yes | `src/osia/router.mjs:231` |

```mermaid
flowchart LR
    subgraph DRAFT["SIA draft: 5 operations"]
        D1["metadata: modes, sectors"]
        D2["generate: /v1/uin, /v1/generate"]
        D3["use: /v1/validate"]
    end
    subgraph EXT["2.0.0 extensions: 18 operations"]
        E1["metadata: health, crypto/status"]
        E2["generate: batch"]
        E3["pool lifecycle: pre-generate, claim,<br/>assign, release, status, cleanup"]
        E4["use: uin lookup, audit"]
        E5["formats: list, get, create,<br/>update, delete"]
    end
    subgraph LEG["Unversioned routes (not OSIA)"]
        L1["src/app.mjs: /generate, /pool/*,<br/>/formats/*, /hash/uin, ..."]
    end
    DRAFT --> EXT
    LEG -. "superseded by" .-> EXT
```

## Schema drift against the SIA draft

All drift is additive, apart from the two items marked **(compatibility)**.

| Schema | Change since the draft |
|---|---|
| `Attributes`, `Error`, `ModeName` | identical |
| `GenerateRequest` | adds `charset`, `excludeAmbiguous`, `formatting`, `lifecycle`, `outputFormat`; `checksum` becomes the `ChecksumAlgorithm` enum; `expiry` and `not_before` gain `format: date-time`; length bounds added to `audience`, `baseUIN`, `issuer`, `pattern`, `sector` |
| `GenerateResponse` | adds 14 properties (`mode`, `issuedAt`, `checksum`, lifecycle claims, `formattedUin`, `integrityHash`, `entropy`, `jwt`, `jsonLd`, …); `mode` and `issuedAt` become required |
| `Mode` | adds defaults (`defaultLength`, `defaultCharset`, `defaultChecksum`), `description`, `requiresBaseUin`, `supportsPiiAttributes` |
| `Sector` | adds `code` and `description`; `name.maxLength` 32 → 64 |
| `ValidateRequest` | adds `charset`, `checkRegistry`, `checksum`, `expectedLength`, `mode`, `pattern`; `uin.maxLength` 128 → 192 |
| `ValidateResponse` | adds `valid`, `checksumValid`, `canonicalUin`, `errors`; **(compatibility)** `status` enum gains `REVOKED` and `RETIRED` |
| `GenerateRequest.checksum` | **(compatibility)** draft enum `[ISO7064]` replaced by `ChecksumAlgorithm`; `ISO7064` is retained as an alias of `ISO7064_MOD37_2`, so draft clients keep working |

Compatibility note: a client generated from the draft with a closed `ValidateResponse.status` enum will
reject `REVOKED` and `RETIRED`. Clients should treat unknown status values as not valid.

Upstream `main` (`f0db8b8`) and this branch differ only in that the four generation operations
(`/v1/uin`, `/v1/generate`, `/v1/batch`, `/v1/uin/pre-generate`) also declare `503`. That response means
hardware entropy is required but unavailable.

## Unversioned routes in `src/app.mjs`

The service also serves an older, unversioned API that predates the OSIA interface and is not part of it.
Each route has a `/v1` equivalent, apart from `/hash/uin` and `/formats/preview`:

| Unversioned route | `/v1` equivalent | Notes |
|---|---|---|
| `GET /health`, `/modes`, `/sectors`, `/crypto/status` | same path under `/v1` | |
| `POST /generate`, `/batch`, `/validate` | `/v1/generate`, `/v1/batch`, `/v1/validate` | the unversioned `SECTOR` path uses `src/sectorToken.mjs` (random salt, non-deterministic); `/v1` uses the deterministic derivation in `src/osia/generator.mjs` |
| `POST /pool/preassign`, `/pool/assign` | `/v1/uin/claim`, `/v1/uin/assign` | |
| `POST /pool/revoke`, `/pool/retire` | `/v1/uin/status` | |
| `POST /uin/pre-generate`, `GET /uin/:uin`, `/uin/:uin/audit` | same path under `/v1` | |
| `GET/POST/PUT/DELETE /formats[/:id]` | `/v1/formats[/{code}]` | unversioned routes address formats by numeric id, `/v1` by code |
| `POST /formats/preview` | none | see proposal P3 |
| `POST /hash/uin`, `/hash/uin/verify` | none | `RIPEMD-160(SHA3-256(UIN ‖ salt))`; the `/v1` `integrityHash` response field covers the generation-time use |

The unversioned routes do not use `BearerAuth` scopes. **Recommendation:** remove them, or place them
behind the same authentication as `/v1`, before any deployment that holds real identifiers. Implementers
should expose only `/v1`.

## Proposed additions (OSIA UIN Interface 2.1)

These are specified in [`api/proposals/uin-2.1-extensions.yaml`](../../api/proposals/uin-2.1-extensions.yaml),
with rationale in [`api/proposals/README.md`](../../api/proposals/README.md). They are **proposals**: none is
implemented and none changes the 2.0.0 contract.

| Id | Proposal | Gap it closes |
|---|---|---|
| P1 | `ISO7064_MOD1271_36` value for `ChecksumAlgorithm` | MOD 37-2 can emit `*`, the USSD field separator; two alphanumeric check characters keep identifiers USSD-, URL- and voice-safe |
| P2 | `GET /v1/keys`: JWKS for `outputFormat: JWT` | JWT representations carry their key in the `jwk` header; relying parties have no authoritative key source |
| P3 | `POST /v1/formats/{code}/preview` | formats can be created and changed through `/v1`, but not dry-run before publication |
| P4 | `POST /v1/sector-tokens/match` | a sector can obtain its token but cannot ask the UIN authority to confirm a token-to-UIN binding it already holds |

## Reproducing this reconciliation

```sh
git show ef1be35:api/uin.yaml > /tmp/sia.yaml    # SIA draft
npx -y @redocly/cli@2 lint api/uin.yaml           # spec validity
npx -y @redocly/cli@2 lint api/proposals/uin-2.1-extensions.yaml
grep -n "operation('" src/osia/router.mjs         # implemented operationIds
```
