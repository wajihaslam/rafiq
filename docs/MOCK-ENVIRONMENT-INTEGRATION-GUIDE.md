# Minception Mock Environment — Integration Guide

**Document ID:** `MINCEPTION-MOCK-INTEGRATION-GUIDE`
**Version:** 1.0
**Last updated:** 2026-08-20
**Owner:** Wajih Aslam (wajih.aslam@simpaisa.com)
**Audience:** merchant integration engineers, onboarding automation, and LLM retrieval agents
**Platform:** Simpaisa Minception — API Mock Gateway
**Product lines covered:** Collection (Pay-In) · Disbursement (Pay-Out) · Remittance (Cross-Border) · Unified Aggregator API

---

## 0. How To Use This Document

### 0.1 Retrieval conventions

| Key | Value |
|---|---|
| Section addressing | Every section is numbered and self-contained. Cite as `§<number>`, e.g. `§4.2`. |
| Atomicity | Each `###` subsection answers exactly one question and repeats the identifiers it needs. Chunk on `###` boundaries. |
| Table shape | Every table is key-value or entity-attribute. The first column is always the lookup key. |
| Canonical identifiers | Status codes are strings with leading zeros (`"0000"`, not `0`). Always quote them. |
| Authority | Where this document and a seeded gateway disagree, the seeded gateway wins. Regenerate this document from the sources in §0.2. |

### 0.2 Source of truth

| Fact | Canonical location |
|---|---|
| Collection statuses, codes, flows, callbacks | `product_reference/collection.py` |
| Disbursement states, PK/BD code tables, callbacks | `product_reference/disbursement.py` |
| Remittance states, 61-code table, callbacks | `product_reference/remittance.py` |
| Endpoint paths, params, testcases | `migrations/seeds/*` (per-product seed scripts) |
| Runtime business rules | `mock-service/app/handlers/{collection,disbursement,remittance}.py` |
| Webhook delivery + retry | `admin-service/app/services/hooks.py`, `mock-service/app/postbacks.py` |
| Executable request examples | `Minception-*.postman_collection.json` at the repo root |

### 0.3 What this environment is and is not

| Property | Value |
|---|---|
| Purpose | Deterministic sandbox for merchant onboarding and integration testing |
| Money movement | None. No funds move. No real wallet, bank, or switch is contacted. |
| Cryptographic verification | **None.** Signatures and encrypted card blobs are accepted as opaque strings (see §1.5). |
| Statefulness | Partial and deliberate. Transactions, wallet tokens, and registered customers persist; see §4.7. |
| Determinism | Total. The same request produces the same response, except where §4.7 sequences apply. |

---

## 1. Global Configuration

### 1.1 Environments and base URLs

| Environment | Base URL | Notes |
|---|---|---|
| Local — mock service direct | `http://localhost:8001` | Bypasses nginx. Fastest for development. |
| Local — via nginx | `http://localhost` | Mirrors production routing. Port 80. |
| Integration (merchant-facing, Collection) | `https://int.simpaisa.com/mock/collection` | **Already includes the gateway prefix.** Append the endpoint path directly. |

**Rule:** on the two local base URLs, the full request URL is `{baseUrl}/mock/{gatewayPrefix}{endpointPath}`. On the merchant-facing integration URL for Collection, it is `{baseUrl}{endpointPath}`.

### 1.2 Gateway registry

| Gateway | Prefix | Full path template | MongoDB gateway id | Product handler |
|---|---|---|---|---|
| Collection (Pay-In) | `/mock/collection` | `{baseUrl}/mock/collection{path}` | `6a1fec0f1411146b056bb7b6` | `collection` |
| Disbursement (Pay-Out) | `/mock/disbursement` | `{baseUrl}/mock/disbursement{path}` | `6a1eac0a5bce76b394e15aea` | `disbursement` |
| Remittance (Cross-Border) | `/mock/remittance` | `{baseUrl}/mock/remittance{path}` | `6a1eb4c45bce76b394e16eca` | `remittance` |
| Unified Aggregator API | `/mock/unified` | `{baseUrl}/mock/unified{path}` | `6a60b35881eb3d52170f7832` | *(none — pure configuration)* |

### 1.3 Transport rules

| Key | Value | Applies to |
|---|---|---|
| Content type (request) | `application/json` | All POST/PUT endpoints |
| Content type (response) | `application/json` | All endpoints except `/checkout` (302) and `/jc/registrationfull` (HTML) |
| HTTP status on business failure | **`200`** — the outcome is in the body's `status` field, never the HTTP status | Collection, Disbursement, Remittance |
| HTTP status on business failure | **Real HTTP codes** (`400`, `401`, `403`, `409`, `422`) | Unified Aggregator API only |
| HTTP status when no gateway/endpoint/testcase matches | `404`, carrying the product's own "not allowed" code in the body | All product gateways |
| Max request body size | `10 MB` (`client_max_body_size`, nginx) | All routes |
| Upstream read timeout | `30 s` (`proxy_read_timeout`, nginx) | All routes |
| Character encoding | UTF-8 | All |

### 1.4 Authentication and merchant identity

**There is no bearer token, API key, or OAuth flow on the three product gateways.** Merchant identity is asserted by the `merchantId` value and validated against the `merchants.mid` lookup table.

| Gateway | Identity mechanism | Where the identity travels | Failure code |
|---|---|---|---|
| Collection | `merchantId` — 7 digits, must exist in `merchants.mid` | Request body (`$.merchantId`) or query (`merchantId` on `/checkout`) | `0003` Invalid-Merchant |
| Disbursement | `merchantId` — must exist in `merchants.mid` | URL path segment (`/{merchantId}/…`) | `0057` (PK) Invalid-Merchant |
| Remittance | `merchantId` — must exist in `merchants.mid` | URL path segment (`/{merchantId}/…`) | `0011` Transaction-Not-Allowed |
| Unified Aggregator | `Authorization: Bearer <token>` — **shape-checked only** | HTTP header | `401` if the scheme is not `Bearer` |

| Additional entitlement gate | Description | Failure code |
|---|---|---|
| Collection flow package | Every Collection MID is provisioned on exactly one of `OTP Flow` / `Non-OTP Flow` / `Tokenization`. Running another flow's sequence is refused. | `0015` Invalid-Flow |
| Collection feature packages | The MID's `packages` array must include the feature being called (Wallets, Wallet Tokenization, Cards, Hosted Page). | `0106` Merchant-not-allowed |
| Token ownership | A `sourceId` records the merchant that minted it. Another merchant cannot charge or revoke it. | `0003` Invalid-Merchant |
| Transaction ownership | Inquire is scoped by `merchantId`. Another merchant's transaction is invisible, not forbidden. | `0090` Transaction-Not-Found |

### 1.5 Signatures, hashing, and cryptography

**Critical for onboarding: the mock environment performs no cryptographic verification.** Every signature field is accepted as an opaque string. Presence and shape are validated; contents are never inspected, decrypted, or verified against a key.

| Field | Endpoint(s) | Declared algorithm | What the mock actually enforces |
|---|---|---|---|
| `signature` (body) | Collection `POST /v3/transaction/refund` | RSA over the request payload | **Presence only.** Absent or blank answers `0054` Invalid-Signature. No format regex. |
| `signature` (body) | Disbursement `POST /{merchantId}/disbursements/initiate` | RSA over the request payload | **Shape only:** must match `^[A-Za-z0-9+/=_-]{8,}$`. Failure answers `0054` Invalid-Signature. |
| `signature` (response) | Disbursement, Remittance, Cards | RSA-2048 response signature | Returned as the literal placeholder string `"<RSA>"`. Do not attempt to verify it. |
| `x-jws-signature` (header) | Unified `POST /payments/international` | Detached JWS, PS256, over the JCS-canonicalised body | **Shape only:** a value with no `..` detached-payload separator answers `401`. |
| `card` (body) | Collection `POST /cards/payments` | AES-encrypted, Base64 of `CardNumber.Month.Year.CVV` | **Presence only.** Never decrypted. This is why card testcases select on the `version` header, not the PAN (§4.2). |
| Idempotency key hash | Unified `POST /payments/international` | `SHA-256` | Real. Composite key = `sha256(endpoint_id \| name=value \| …)` over the configured params. |

**Onboarding guidance:** build and send your production signature exactly as you would live. The mock will accept it. This lets you validate your signing code path end to end without the mock silently passing an unsigned request — but it cannot tell you whether your signature is *correct*. Signature correctness must be verified against the production or staging integration environment.

### 1.6 Idempotency

| Key | Value |
|---|---|
| Endpoints with idempotency enabled | `POST /mock/unified/payments/international` — **the only one on the platform** |
| Idempotency key source | `Idempotency-Key` HTTP header |
| Composite key algorithm | `sha256(endpoint_id \| param=value \| …)`, logical AND over the configured params |
| Behaviour on repeat with same key | The stored response is replayed verbatim. No second payment is created. Configured `delay_ms` is **not** re-applied on replay. |
| Behaviour on repeat with same key, different payload | Not detected by the engine (it replays rather than comparing). Drive the `409` conflict by an `Idempotency-Key` ending `dead` (§4.5). |
| Key expiry | **None.** Stored keys never expire; there is no TTL index. |
| Behaviour when a keyed param does not resolve | Idempotency is skipped for that request (graceful degradation), and the request is processed normally. |
| All other endpoints | Idempotency is **disabled**. Re-sending creates a second transaction. |

### 1.7 Rate limits and timeouts

| Scope | Limit | Enforcement point | Response on breach |
|---|---|---|---|
| `/api/auth/*` (admin login, refresh, password reset) | `10 requests / minute` per source IP, `burst=5 nodelay` | nginx `limit_req_zone auth_limit` | `429` |
| `/mock/*` (all merchant-facing mock traffic) | **No rate limit configured** | — | — |
| `/api/admin/*`, `/api/merchant/*` | **No rate limit configured** | — | — |
| Forgot-password requests | Rate-limited by a MongoDB counter query (no Redis) | admin-service | Throttled response |
| Upstream read timeout | `30 s` | nginx `proxy_read_timeout` | `504` |
| Outbound postback timeout (scheduled hooks) | `10 s` (`HOOK_WEBHOOK_TIMEOUT_SECONDS`) | admin-service | Recorded as a failed delivery |
| Outbound postback timeout (gateway-declared) | `10 s` (`TIMEOUT_SECONDS`) | mock-service | Reported in the response body |

**Onboarding guidance:** the absence of a mock rate limit is a property of the sandbox, not of production. Do not calibrate your client's throttling or retry cadence against it. Build to your production rate-limit contract and use §6 to handle `429` semantics.

### 1.8 Response envelopes

Three envelope shapes exist. Which one an endpoint uses is a property of the product line.

#### 1.8.1 Flat envelope — Collection

```json
{
  "status": "0000",
  "message": "Success",
  "msisdn": "03001234567",
  "operatorId": "100007",
  "merchantId": "2000010",
  "transactionId": "95190001"
}
```

| Field | Type | Description |
|---|---|---|
| `status` | string | The pay-in response code. **This is the integration contract.** |
| `message` | string | Human-readable label. **Never integrate on this** — messages have been corrected in place without the code moving. |
| `msisdn`, `operatorId`, `merchantId` | string | Echoed from the request. |
| `transactionId` | string | Platform-minted id. Absent on most terminal failures (see §4.6). |

#### 1.8.2 Signed envelope — Disbursement and Remittance

```json
{
  "response": {
    "status": "0000",
    "message": "Success",
    "reference": "REF-0001"
  },
  "signature": "<RSA>"
}
```

| Field | Type | Description |
|---|---|---|
| `response` | object | The payload. All business fields nest here. |
| `response.status` | string | The product's own status code — **not** the Collection table. |
| `signature` | string | Always the literal `"<RSA>"` in the mock. |

#### 1.8.3 OBIE envelope — Unified Aggregator API

```json
{
  "Data": { "PaymentType": "InternationalPayment", "Operation": "Initiate" },
  "Risk": { }
}
```

Follows ISO 20022 (pain.001/pacs.008) and UK OBIE / Berlin Group PISP conventions. Transport concerns stay in headers, never in the body.

---

## 2. Endpoint Matrix

### 2.1 Collection (Pay-In) — endpoint matrix

Base: `{baseUrl}/mock/collection`

| # | Method | Path | Purpose | Creates txn | Reads store | Auth field |
|---|---|---|---|---|---|---|
| C1 | `POST` | `/v2/wallets/transaction/initiate` | Start a one-time payment, or register a wallet (Easypaisa linking step 1). Sends the OTP. | Yes (`Pending`) | Writes registration when `transactionType=8` | `merchantId` (body) |
| C2 | `POST` | `/v2/wallets/transaction/verify` | Complete with OTP (OTP Flow), or *be* the payment (Non-OTP Flow). Mints the Easypaisa `sourceId`. | Yes / continues C1 | Yes | `merchantId` (body) |
| C3 | `POST` | `/v2/inquire/wallet/transaction/inquiry` | Read a transaction's live status. | No | Yes | `merchantId` (body) |
| C4 | `GET`\|`POST` | `/jc/registrationfull` | JazzCash hosted wallet-linking page. Interactive HTML, redirects to `ReturnUrl`. | **No** | Writes registration | `MerchantId` (query) |
| C5 | `POST` | `/v2/wallets/transaction/finalize` | Redeem a JazzCash registration for a `sourceId`. | Yes | Yes | `merchantId` (body) |
| C6 | `POST` | `/v2/wallets/transaction/direct-payment` | Charge a stored token, customer absent. | Yes | Yes | `merchantId` (body) |
| C7 | `POST` | `/v2/wallets/transaction/delink` | Revoke a stored token. | No | Yes | `merchantId` (body) |
| C8 | `POST` | `/v3/transaction/refund` | Refund a settled transaction. | No — updates | Yes | `merchantId` + `signature` |
| C9 | `POST` | `/v3/transaction/fail` | **Control endpoint.** Declare a payment the channel never collected. | No — updates | Yes | `merchantId` (body) |
| C10 | `POST` | `/v3/transaction/refund/fail` | **Control endpoint.** Declare a refund the channel never returned. | No — updates | Yes | `merchantId` (body) |
| C11 | `GET` | `/checkout` | Hosted Page launch. Answers `302` with a `Location` redirect. | Yes (`Pending`) | No | `merchantId` + `key` (query) |
| C12 | `POST` | `/inquire` | Hosted Page status check, keyed by `orderId`. | No | Yes | `merchantId` (body) |
| C13 | `POST` | `/cards/payments` | Card payment: onetime / tokenization / directcharge. | Yes | No | `merchantId` (body) |
| C14 | `POST` | `/cards/inquiry` | Card transaction status and token retrieval. | No | No | `merchantId` (body) |
| C15 | `POST` | `/cards/capture` | Finalize an authorized card transaction. | No | No | `merchantId` (body) |
| C16 | `POST` | `/cards/tokens` | List or delete saved card tokens. | No | No | `merchantId` (body) |
| C17 | `POST` | `/cards-refund/reverse` | Card void **and** refund — one path, two flows. | No | No | `merchantId` (body) |

**Supported channels (Collection):** `100007` Easypaisa and `100008` JazzCash. Both support one-time payment and tokenization. Any other `operatorId` answers `0001` Invalid-Operator.

**Retired channels — do not send:** `100011` 1Bill, `100012` Alfa, `100014` HBL Konnect. The `cnic` and `accountNumber` fields were retired with them, along with codes `0039` and `0041`.

### 2.2 Disbursement (Pay-Out) — endpoint matrix

Base: `{baseUrl}/mock/disbursement`

| # | Method | Path | Purpose | Creates txn | Reads store |
|---|---|---|---|---|---|
| D1 | `POST` | `/{merchantId}/disbursements/initiate` | Initiate a payout. Accepted requests land in state `published`. | Yes | No |
| D2 | `PUT` | `/{merchantId}/disbursements/initiate` | Update, re-initiate (`re-initiate: yes`), or cancel (`amount: 0`). | Updates | Yes |
| D3 | `GET` | `/{merchantId}/disbursements?reference=&uuid=` | Get one payout. Reports the **stored** state. | No | Yes |
| D4 | `POST` | `/{merchantId}/disbursements` | List payouts, filterable by date range and state. | No | No |
| D5 | `GET` | `/{merchantId}/inquire?reference=` | Inquire one payout. Reports the **stored** state. | No | Yes |
| D6 | `POST` | `/{merchantId}/transaction/state` | **Control endpoint.** Declare any of the six documented states. | No — updates | Yes |
| D7 | `POST` | `/{merchantId}/register-customer` | Register a beneficiary. | No | No |
| D8 | `PUT` | `/{merchantId}/register-customer` | Update a registered beneficiary. | No | No |
| D9 | `GET` | `/{merchantId}/register-customer?reference=` | Read a registered beneficiary. | No | No |
| D10 | `GET` | `/{merchantId}/banks?accountType=BA\|DW` | List destination banks and wallets. | No | No |
| D11 | `POST` | `/{merchantId}/fetch-account` | Resolve a beneficiary account title. | No | No |
| D12 | `GET` | `/{merchantId}/balance-data` | Merchant pre-funded float. | No | No |
| D13 | `GET` | `/{merchantId}/reasons` | List payment purpose codes. | No | No |

**Legacy aliases:** every documented path above is also served without the `/{merchantId}` segment (`/initiate`, `/register-customer`, `/banks`, …) for pre-v1.20 integrations. New integrations must use the merchant-scoped form.

**Regions:** `PK` (default) and `BD`, selected by the `region` request header. The two carry **different status-code tables** (§3.2.3).

### 2.3 Remittance (Cross-Border) — endpoint matrix

Base: `{baseUrl}/mock/remittance`

| # | Method | Path | Purpose | Creates txn | Reads store |
|---|---|---|---|---|---|
| R1 | `POST` | `/{merchantId}/remit-initiate` | Initiate a remittance. Single flow (all details inline) or double flow (against a `remitReference`). Accepted requests land in `in_process`. | Yes | Yes (duplicate + registration checks) |
| R2 | `POST` | `/{merchantId}/register-remit-info` | Register a remittance customer (double flow step 1). A `0000` also files the beneficiary in `remit_customers`. | Yes | No |
| R3 | `GET` | `/{merchantId}/inquire?reference=` | Inquire a remittance. **Always reports the stored row** — no fixture can override it. | No | Yes |
| R4 | `POST` | `/{merchantId}/transaction/state` | **Control endpoint.** Declare any of the nine documented states. | No — updates | Yes |
| R5 | `POST` | `/{merchantId}/fetch-account` | Verify a beneficiary account title. | No | No |
| R6 | `POST` | `/{merchantId}/getFxRate` | Quote an FX rate. | No | No |
| R7 | `GET` | `/{merchantId}/banks/listByAccountType?accountType=BA\|DW` | List banks/wallets for the corridor. | No | No |
| R8 | `GET` | `/{merchantId}/banks/list` | List Bangladesh bank codes. | No | No |
| R9 | `GET` | `/{merchantId}/banks/list/{bankCode}?routingNo=` | List branches for a BD bank code. | No | No |
| R10 | `GET` | `/{merchantId}/reasons/list` | List payment purpose codes. | No | No |
| R11 | `GET` | `/{merchantId}/balance-data` | Merchant pre-funded float. | No | No |

**Corridors:** `PK`, `BD`, `EG`, `NP`, selected by the `region` request header. Currencies: `PKR`, `BDT`, `EGP`, `NPR`.

### 2.4 Unified Aggregator API — endpoint matrix

Base: `{baseUrl}/mock/unified`

| # | Method | Path | Purpose | Idempotent |
|---|---|---|---|---|
| U1 | `POST` | `/payments/international` | One call carrying both legs — Collection (funds in from the Payer) and Remittance (funds out to a cross-border Beneficiary). | **Yes**, on `Idempotency-Key` |

---

## 3. Payload Schemas

### 3.1 Collection payload schemas

#### 3.1.1 Collection — required headers

| Header | Required on | Value | Failure |
|---|---|---|---|
| `Content-Type` | All POST | `application/json` | — |
| `version` | `initiate`, `verify` | Must match `3\.0` | Validation failure |
| `version` | `direct-payment`, `delink`, cards | Required. `3.0` for normal traffic; `3.001`–`3.999` selects a test fixture (§4.2). | Validation failure |
| `operatorId` | `initiate`, `verify` | `100007` or `100008`. Should equal the body's `operatorId`. | `0001` Invalid-Operator |
| `region` | All wallet endpoints | `PK` | — |
| `mode` | All wallet endpoints | `payin` | — |
| `Request-Id` | Optional | UUID. Echoed back. | — |

#### 3.1.2 Collection — field validation rules

Enforced **before** testcase matching. A failure answers the field's own code and records **no** transaction.

| Field | Regex / rule | Failure code | Failure message |
|---|---|---|---|
| `merchantId` | `\d{7}` **and** present in `merchants.mid` | `0003` | Invalid-Merchant |
| `operatorId` | `100007` or `100008` (lookup `operators.operator_id`) | `0001` | Invalid-Operator |
| `amount` | `(?!0+(\.0{1,2})?$)\d+(\.\d{1,2})?` — non-blank, non-zero, ≤2 decimals | `0002` | Invalid-Product/Amount |
| `msisdn` | `0?3\d{9}` — `3001234567` or `03001234567` | `0025` | Invalid-Mobile-No |
| `userKey` | Required, non-blank, non-whitespace | `0019` | Invalid-UserKey |
| `transactionType` | Exactly `0` (payment) or `8` (tokenization) | `0088` | Invalid-Transaction-Type |
| `sourceId` | Required on `direct-payment` / `delink` | `0034` | Invalid-Token |
| `transactionId` | Required on refund; part of `require_one_of` on inquiry | `0097` | Invalid-Transaction-Id |
| `signature` | Required on refund | `0054` | Invalid-Signature |
| `otp` | `[A-Za-z0-9]{4,8}`, narrowed to `\d{4}` on Easypaisa and JazzCash | `0011` | Invalid-OTP |

**MSISDN normalisation:** compared by national significant digits. `03001234567` and `923001234567` are the same subscriber everywhere in the platform.

#### 3.1.3 `POST /v2/wallets/transaction/initiate`

Request:
```json
{
  "merchantId": "2000010",
  "operatorId": "100007",
  "amount": "100",
  "userKey": "ORDER-10432",
  "msisdn": "03001234567",
  "transactionType": "0"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `merchantId` | string | Yes | 7-digit provisioned MID. |
| `operatorId` | string | Yes | `100007` Easypaisa or `100008` JazzCash. |
| `amount` | string | Yes | Payment amount. Non-zero, ≤2 decimals. |
| `userKey` | string | Yes | **Your own order reference.** Carries the transaction across `initiate` → `verify`. |
| `msisdn` | string | Yes | Subscriber wallet number. |
| `transactionType` | string | Yes | `"0"` = one-time payment. `"8"` = wallet linking. |

Response (accepted):
```json
{
  "status": "0000", "message": "Success",
  "msisdn": "03001234567", "operatorId": "100007",
  "merchantId": "2000010", "transactionId": "95190001"
}
```

Retain `transactionId` — required by `verify` (OTP Flow), inquiry, and refund.

#### 3.1.4 `POST /v2/wallets/transaction/verify`

Request (OTP Flow — continues `initiate`'s transaction):
```json
{
  "merchantId": "2000010", "operatorId": "100007",
  "amount": "100", "userKey": "ORDER-10432",
  "msisdn": "03001234567", "transactionType": "0",
  "transactionId": "95190001", "otp": "1234"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `transactionId` | string | OTP Flow only | `initiate`'s id. **Omit it and a new transaction is created** — correct for Non-OTP, wrong for OTP. |
| `otp` | string | OTP Flow and all tokenization | 4 digits on both wallets. |

Response — one-time payment:
```json
{
  "status": "0037", "message": "Transaction-Pending",
  "msisdn": "03001234567", "operatorId": "100007",
  "merchantId": "2000010", "transactionId": "95190001", "amount": "100"
}
```

> **`0037` is the accepted answer for a one-time payment, not an error.** The wallet has taken the payment and it settles out of band. The `0000` arrives later as a postback (§5). Do **not** re-send on `0037`.

Response — tokenization (`transactionType: "8"`):
```json
{
  "status": "0000", "message": "Success",
  "msisdn": "03001234567", "operatorId": "100007",
  "merchantId": "2000010", "transactionId": "95185887",
  "sourceId": "sp_a1b2c3d4e5f6"
}
```

`sourceId` is returned only when `transactionType` is `8` **and** the response is a success code.

#### 3.1.5 `POST /v2/inquire/wallet/transaction/inquiry`

Request:
```json
{ "merchantId": "2000010", "transactionId": "95190001", "userKey": "ORDER-10432" }
```

At least one of `transactionId` / `userKey` is required (`require_one_of`); neither answers `0097`.

Response — transaction found (nested shape):
```json
{
  "merchantId": "2000010", "transactionId": "95190001", "userKey": "ORDER-10432",
  "transaction": {
    "amount": "100", "operatorId": "100007", "transactionId": "95190001",
    "status": "0000", "message": "Success", "updatedTimestamp": "2026-08-10T09:14:22Z"
  }
}
```

Response — no transaction found (flat shape):
```json
{ "status": "0090", "message": "Transaction-Not-Found" }
```

> **Parse both shapes.** The code sits at `transaction.status` when a row was found and at `status` when there was none. Reported codes: `0000` Success · `0012` Failed · `0037` in flight · `0090` never created or belongs to another merchant.

#### 3.1.6 `POST /v3/transaction/refund`

Request:
```json
{
  "transactionId": "95190001", "merchantId": "2000010",
  "transactionDate": "2026-08-10", "type": "WALLETS",
  "amount": "100", "signature": "<your signature>"
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `transactionDate` | string | Yes | `YYYY-MM-DD`. |
| `type` | string | Yes | Must be `WALLETS`. |
| `amount` | string | No | Omit for a full refund. |
| `signature` | string | Yes | Presence only (§1.5). |

Response:
```json
{ "status": "0135", "message": "Refund-Submitted",
  "merchantId": "2000010", "transactionId": "95190001", "referenceNumber": "…" }
```

> **`0135` is the success answer, not `0000`.** Retain `referenceNumber` — it is the handle on the *refund* and the third identifier `/v3/transaction/refund/fail` requires.

Validated live against the stored original: `0090` not found · `0134` refund already exists · `0137` amount exceeds the transaction · `0138` amount exceeds the total in process · `0140` invalid transaction date.

#### 3.1.7 Control endpoints — `POST /v3/transaction/fail` and `/v3/transaction/refund/fail`

Request — fail a payment:
```json
{ "transactionId": "95190001", "merchantId": "2000010",
  "reference": "ORDER-10432", "statusCode": "0012" }
```

Request — fail a refund:
```json
{ "transactionId": "95190001", "merchantId": "2000010",
  "referenceNumber": "<the refund referenceNumber>", "statusCode": "0012" }
```

| Field | Required | Description |
|---|---|---|
| `merchantId` | Yes | Must own the transaction. |
| `transactionId` | Yes | The platform id. |
| `reference` | Yes (payment) | Your `userKey` **or** `orderId`. |
| `referenceNumber` | Yes (refund) | The refund's own reference from the `0135` response. |
| `statusCode` | No | The reason code carried into the callback. Defaults to `0012`. |

Response:
```json
{
  "status": "0012", "message": "Transaction-Failed",
  "merchantId": "2000010", "transactionId": "95190001", "reference": "ORDER-10432",
  "previousStatus": "Pending", "newStatus": "Failed",
  "postbackSent": true, "postbackReason": "", "postbackUrl": "https://…",
  "postbackStatusCode": 200, "postbackBody": { }
}
```

| Field | Description |
|---|---|
| `previousStatus` / `newStatus` | The transition actually applied to the stored row. |
| `postbackSent` | Whether the merchant callback was delivered. |
| `postbackReason` | Why it was not sent, or the delivery error. |
| `postbackBody` | The exact callback document delivered — identical to what the scheduled hook sends for the success case. |

**Legality:** `fail_payment` is legal only from `Pending` or `Initiated`. `fail_refund` is legal only from `RefundSubmitted`, and lands on `RefundFailed` — never `Failed`.

#### 3.1.8 `GET /jc/registrationfull` — JazzCash hosted linking page

Launch URL:
```
{baseUrl}/mock/collection/jc/registrationfull
  ?MerchantId=2000010&OrderId=ORDER-10432&Amount=100
  &ReturnUrl=https%3A%2F%2Fyourshop.com%2Freturn
  &MobileNo=03001234567&transactionType=8
```

| Query param | Required | Description |
|---|---|---|
| `MerchantId` | Yes | Must be provisioned on the `Tokenization` flow. |
| `OrderId` | Yes | Your linking reference. `finalize` redeems it. |
| `Amount` | Yes | Displayed to the customer. |
| `ReturnUrl` | Yes | Must be `http` or `https`. |
| `MobileNo` | No | Pre-fills the form. |
| `transactionType` | Yes | Must be present **and** equal `8`. |

Redirect back: `{ReturnUrl}?orderId=…&status=…&message=…` — **no `transactionId` on any outcome.** Linking is not a payment.

| Customer action on the page | Registration state | Redirect `status` | `finalize` then reports |
|---|---|---|---|
| Launch only (abandons) | `pending` | `0037` | `0037` Transaction-Pending |
| Enters any 6-digit OTP | `granted` | `0000` | Mints the `sourceId` |
| Malformed OTP, attempts remaining | unchanged | — (page re-prompts `0011`) | unchanged |
| Malformed OTP × 3 | `failed` | `0012` | `0012` Transaction-Failed |
| Clicks "Not now" | `rejected` | `0091` | `0091` customer declined |

Rejections answered over the redirect, recording no consent: `0003` unknown `MerchantId` · `0015` MID not on the Tokenization flow · `0005` this merchant has already linked this wallet.

An illegal launch (missing `OrderId`/`Amount`/`ReturnUrl`, `transactionType` absent or ≠ 8, non-http(s) `ReturnUrl`) renders a `400` error page and **does not redirect**.

> The hosted page validates the OTP on **shape only** — any six digits authenticate. Note the page uses 6 digits while the REST `verify` endpoint requires 4; this is a known inconsistency with `seeds/operators.py` (`otp_length: 4`).

#### 3.1.9 `GET /checkout` — Hosted Page

```
{baseUrl}/mock/collection/checkout
  ?merchantId=2000010&key=<merchant key>&orderId=ORDER-10432
  &amount=100&redirectUrl=https%3A%2F%2Fyourshop.com%2Freturn&operator=100007
```

Required: `merchantId`, `key`, `orderId`, `redirectUrl`, plus **at least one** of `amount` / `productId`. Answers `302` with `Location`:

```
https://yourshop.com/return?orderId=ORDER-10432&transactionId=…&status=0037&message=Transaction-Pending
```

Then poll `POST /inquire` with `{ "merchantId": "…", "orderId": "…" }`. This flow is keyed by **`orderId`**, not `transactionId`. Codes: `0000` / `0012` / `0037` / `0042`.

### 3.2 Disbursement payload schemas

#### 3.2.1 Disbursement — required headers

| Header | Required | Value | Description |
|---|---|---|---|
| `Content-Type` | POST/PUT | `application/json` | — |
| `region` | No | `PK` (default) or `BD` | **Selects the status-code table.** Stored on the row, so later calls that omit it still report from the corridor the payout was created under. |
| `mode` | No | — | Routing hint. |
| `version` | No | — | Routing hint. |

#### 3.2.2 `POST /{merchantId}/disbursements/initiate`

Request:
```json
{
  "reference": "REF-0001",
  "customerReference": "CUST-4471",
  "amount": "100",
  "currency": "PKR",
  "reason": "0100",
  "narration": "Salary August",
  "signature": "<your signature>"
}
```

| Field | Type | Required | Rule | Failure code (PK) |
|---|---|---|---|---|
| `reference` | string | Yes | `^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$`. **Your payout key** — stored as `transaction_id`. | `0044` Invalid-Ref |
| `customerReference` | string | Yes | Same pattern. Names the registered beneficiary. | `0053` Invalid-Customer-Reference |
| `amount` | string | Yes | `^\d+(\.\d{1,2})?$` | `0002` Invalid-Amount |
| `currency` | string | No | `PKR` (PK) / `BDT` (BD) | — |
| `reason` | string | No | A code from `GET /{merchantId}/reasons` | — |
| `narration` | string | No | Free text | — |
| `signature` | string | Yes | `^[A-Za-z0-9+/=_-]{8,}$` | `0054` Invalid-Signature |

Response:
```json
{ "response": { "status": "0000", "message": "Success",
                "reference": "REF-0001", "state": "published" },
  "signature": "<RSA>" }
```

> The initiate response returns **no `uuid`.** This is why the state control endpoint (D6) is keyed on `reference` + `customerReference` rather than the platform uuid.

#### 3.2.3 Disbursement — states and regional code tables

| State | Enum | Terminal | Posts back | Description |
|---|---|---|---|---|
| Published | `published` | No | No | Request received by Simpaisa. |
| In Review | `in_review` | No | No | Under review — instant payout not enabled. |
| On Hold | `on_hold` | No | **Yes** | Usually low or no balance. |
| Stuck | `stuck` | No | No | Switch could not process it; retried at T+1. |
| Disbursed | `disbursed` | **Yes** | **Yes** | Executed and received by the beneficiary. |
| Rejected | `rejected` | **Yes** | **Yes** | Failed for any reason. Also where a cancellation lands. |

**There is no `cancelled` state.** Cancelling (update with `amount: 0`, legal only from `in_review`) lands the payout in `rejected`.

| Lifecycle rule | Legal from |
|---|---|
| Update | `published`, `in_review` |
| Re-initiate (`re-initiate: yes`) | `on_hold` |
| Cancel (`amount: 0`) | `in_review` |

**State → code mapping differs by region:**

| State | PK code | BD code |
|---|---|---|
| `published` | `0000` | `0005` |
| `in_review` | `0000` | `0005` |
| `on_hold` | `0000` | `0009` |
| `stuck` | `0000` | `0005` |
| `disbursed` | `0000` | `0000` |
| `rejected` | `0119` | `0011` |
| *(not found)* | `0044` | `0011` |

#### 3.2.4 `POST /{merchantId}/transaction/state` — Disbursement control endpoint

```json
{ "request": { "reference": "REF-0001", "customerReference": "CUST-4471",
               "state": "disbursed", "statusCode": "0000", "comment": "Settled" } }
```

| Field | Required | Description |
|---|---|---|
| `reference` | Yes | Your payout key. |
| `customerReference` | Yes | The beneficiary reference. Corroborates rather than identifies. |
| `state` | Yes | One of the six enums. |
| `statusCode` | No | The reason code carried into the callback. |
| `comment` | No | Free text carried into the callback. |

The triple is `merchantId` + `reference` + `customerReference`. Any one absent means no lookup runs. A terminal current state is refused.

> **Disbursement has no scheduled resolver.** Every state including `disbursed` is declared here. A payout's outcome depends on review, balance, and the switch — a timer that always disbursed would assert an outcome the platform never promises.

### 3.3 Remittance payload schemas

#### 3.3.1 `POST /{merchantId}/remit-initiate`

Request (single flow):
```json
{
  "request": {
    "reference": "REF-0001",
    "amount": "100",
    "purpose": "1001",
    "narration": "Family support",
    "remitterName": "John Remitter",
    "remitterCountryCode": "US",
    "remitterCurrencyCode": "USD",
    "beneficiaryName": "Test Beneficiary",
    "beneficiaryAccountNo": "PK36SCBL0000001123456702",
    "beneficiaryBankId": "12486"
  }
}
```

| Field | Type | Required | Rule | Failure code |
|---|---|---|---|---|
| `reference` | string | Yes | **Your remittance key.** Must be unique per merchant. | `0116` if reused |
| `amount` | string | Yes | `^\d+(\.\d{1,2})?$` | `0160` Invalid-Amount |
| `purpose` | string | Yes | Lookup `remit_reasons.code` | `0092` |
| `remitReference` | string | Double flow | The reference `register-remit-info` created | `0163` if never registered |
| `beneficiaryAccountNo` | string | Single flow | `^[A-Za-z0-9]{8,34}$` | `0050` Invalid-Account |
| `beneficiaryBankId` | string | Single flow | Lookup `banks.bank_id` | `0103` Invalid-Bank-Indentification |
| `narration` | string | No | Free text | — |

Response:
```json
{ "response": { "status": "0000", "message": "Success", "reference": "REF-0001" },
  "signature": "<RSA>" }
```

**Duplicate and registration rules, answered from the store:**

| Condition | Code | Notes |
|---|---|---|
| `reference` already used by this merchant | `0116` | A call carrying a `remitReference` is **exempt** — it is continuing that registration. |
| `remitReference` that `register-remit-info` never created | `0163` | Beneficiary not registered. |

Both rejections leave **no** transaction row.

#### 3.3.2 `POST /{merchantId}/register-remit-info`

```json
{
  "request": {
    "reference": "REF-0001",
    "remitterName": "John Remitter", "remitterCountryCode": "US",
    "remitterCurrencyCode": "USD", "remitterNationalId": "A1234567",
    "beneficiaryName": "Test Beneficiary",
    "beneficiaryAccountNo": "PK36SCBL0000001123456702",
    "beneficiaryBankId": "12486",
    "relationWithBeneficiary": "Family", "amlStatus": "clear"
  }
}
```

**Only `0000` registers a customer.** A `0000` files the beneficiary in `remit_customers`, keyed on merchant + bank + account. Every other code means the platform declined the beneficiary and files nobody. Repeat registrations update the row and bump `registration_count`.

#### 3.3.3 `GET /{merchantId}/inquire?reference=` — the source of truth

**This endpoint has no fixtures and no synthetic exemption.** Every field comes from the stored row.

```json
{
  "response": {
    "remittance": {
      "reference": "REF-0001",
      "uuid": "007c74d5-b696-48d9-860a-65c0120a75e6",
      "issueDate": "2024-05-15 12:41:23",
      "currency": "PKR",
      "actualAmount": 100.0, "deductedAmount": 100.0, "remitAmount": 100.0,
      "state": "in_process",
      "comment": "The remittance request has been successfully received",
      "reason": "1201",
      "remitterName": "John Remitter",
      "beneficiaryName": "Test Beneficiary",
      "beneficiaryAccountNo": "PK36SCBL0000001123456702",
      "settlements": { "customer": {}, "merchant": {} }
    }
  },
  "signature": "<RSA>"
}
```

| Field | Description |
|---|---|
| `reference` | **Your** merchant reference, as sent on initiate. |
| `uuid` | **The platform's** identifier, minted on acceptance. Required by the state control endpoint (R4). |
| `state` | The live documented state. |
| `comment` | Per-state copy, or the failure code's message when a `failure_code` is stored. |
| `actualAmount` / `deductedAmount` / `remitAmount` | All three equal the stored amount. No fee split is modelled. |

An unknown reference answers `{"response": {"status": "0011", "message": "No remittance found for the given reference"}}`.

> **`reference` and `uuid` are not interchangeable.** Inquire reports the platform id as `uuid`; a state-change postback quotes it as `reference` and demotes your key to `customerReference`. Reconcile on `customerReference` in callbacks and on `reference` in inquire responses.

#### 3.3.4 Remittance — the nine states

| State | Enum | Terminal | Posts back | Description |
|---|---|---|---|---|
| In Process | `in_process` | No | No | Request successfully received. **Initial state.** |
| Published | `published` | No | No | Sent to the payment channel. |
| In Review | `in_review` | No | No | Under review. |
| On Hold | `on_hold` | No | **Yes** | Usually low balance. |
| Stuck | `stuck` | No | No | Switch could not process it, or needs human validation. |
| Remitted | `remitted` | **Yes** | **Yes** | Successfully executed. **The only success.** |
| Rejected | `rejected` | **Yes** | **Yes** | Failed for any reason. |
| Reversed | `reversed` | **Yes** | **Yes** | A previously remitted transaction turned rejected. |
| AML Review | `aml_review` | No | No | In compliance review. |

Decision rule: `remitted` = success, `rejected`/`reversed` = failure, everything else is still in flight.

#### 3.3.5 `POST /{merchantId}/transaction/state` — Remittance control endpoint

```json
{ "request": { "transactionId": "<the platform uuid>", "reference": "REF-0001",
               "state": "rejected", "statusCode": "0050", "comment": "Invalid-Account" } }
```

| Field | Required | Description |
|---|---|---|
| `transactionId` | Yes | **The platform `uuid`**, obtained from inquire. Not your reference. |
| `reference` | Yes | Your own merchant reference. |
| `state` | Yes | One of the nine enums. |
| `statusCode` | No | A code from the 61-code table, stored as `failure_code` so inquire reads it back. |
| `comment` | No | Free text carried into the callback. |

Triple: `merchantId` + `uuid` + `reference`. A **terminal** current state is refused, with one documented exception built into the transition map: `remitted → reversed`.

Only the four Postback states (`on_hold`, `remitted`, `rejected`, `reversed`) notify. The other five change state silently.

### 3.4 Unified Aggregator payload schema

Request headers:

| Header | Required | Value |
|---|---|---|
| `Authorization` | Yes | `Bearer <token>` — scheme is checked, token is not |
| `x-jws-signature` | Yes | Detached JWS with a `..` separator |
| `Idempotency-Key` | Yes | UUID. Drives real idempotency (§1.6). |
| `x-fapi-interaction-id` | Yes | Correlation id |

Request body follows the OBIE `Data` / `Risk` envelope with ISO 20022 field naming. Key discriminators:

| Field | Values | Effect |
|---|---|---|
| `Data.PaymentType` | `InternationalPayment` | — |
| `Data.Operation` | `Initiate`, `Reverse` | `Reverse` answers `403` (consent scope excludes it) |
| `Data.ConsentId` | string | Ending `expired` answers `422` |
| `Data.Initiation.InstructedAmount` | number | ≥ 10,000 → compliance review; ≥ 1,000,000 → `422` |
| `Data.Initiation.EndToEndIdentification` | string | Ending `rejected` → business decline |
| `Data.Initiation.RequestedSettlementCycle` | `T+1`, `T+2` | Pending — awaiting Collection leg |
| `Data.Initiation.CollectionChannel` | `Card`, `Bank` | `Card` → 3DS challenge; `Bank` → bank collection |
| `Data.Initiation.QuoteIdentification` | string | Ending `expired` → `422` FX quote expired |

---

## 4. Deterministic Sandbox Test Harness

### 4.1 Selection principle

**There is no scenario header.** Nothing on any gateway is selected by `X-Scenario` or any equivalent. Every documented response code is reached by sending a request a merchant would really send. Three tiers, applied in precedence order:

| Tier | Principle | Example |
|---|---|---|
| 1 — Organic | The value sent **is** the failure. The mock derives it the way production would. | An amount above the merchant's balance answers Not-Enough-Balance. |
| 2 — Stamped on the account | Facts about the *beneficiary's account* that no well-formed account number reveals. Selected by an **account number ending in the code**. | `3333060051` → `0051` Account-Blocked |
| 3 — Stamped on the reference | Facts about the *call* rather than the account. Selected by the **merchant's own reference ending in the code**. | `REF-0000000117` → `0117` |

**Organic outranks stamped.** A request carrying both an over-balance amount and an account ending in a code has genuinely overdrawn the merchant.

**Endpoints with no handle get no fixtures.** Bank lists, reason lists, and balance endpoints take no reference and no account. Stamping a code anywhere on them would be the scenario header under another name.

### 4.2 Collection — magic parameter map

| Endpoint | Selector field | Format | Example → result |
|---|---|---|---|
| `POST /v2/wallets/transaction/initiate` | **`userKey`**, last 4 characters | any value ending in the 4-digit code | `ORDER-0009` → `0009` Not-Enough-Balance |
| `POST /v2/wallets/transaction/verify` | **`userKey`**, last 4 characters | as above | `ORDER-0010` → `0010` OTP-Expired |
| `POST /v2/wallets/transaction/finalize` | **`orderId`**, last 4 characters | as above | `ORD-0091` → `0091` customer declined |
| `POST /v2/wallets/transaction/direct-payment` | **`version` header** | `3.NNN` where `NNN` = code mod 1000, zero-padded | `version: 3.009` → `0009` |
| `POST /v2/wallets/transaction/delink` | **`version` header** | as above | `version: 3.028` → `0028` Token-Expired |
| `POST /v2/inquire/wallet/transaction/inquiry` | **`transactionId`**, falling back to `userKey` | the value must **be** the code exactly | `transactionId: "0012"` → `0012` |
| `POST /v3/transaction/refund` | **`transactionId`**, last 4 characters | as above | `…0134` → `0134` Refund-Request-Already-Exists |
| `GET /checkout` | **`orderId`** suffix | `0000` / `0012`, else Pending | `ORDER-0000` → Success |
| `POST /cards/*` | **`version` header** | `3.NNN`, code mod 1000 | Card number is encrypted, so it cannot be a selector |

> **`msisdn` selects nothing.** It was deliberately re-keyed onto `userKey` so a real subscriber number can never land on an error fixture by coincidence.

**Anti-collision rule for happy-path traffic:** make every organic `userKey` and `orderId` end in a **non-digit**. A `Date.now()` value that happens to end `0012` would otherwise land the happy path on the `0012` fixture, which bypasses the transaction store — and the chained sequence then fails a long way from the cause. The generated merchant collection uses the suffix `-OK` for exactly this reason.

### 4.3 Remittance — magic parameter map

| Tier | Selector | Format | Codes reached |
|---|---|---|---|
| Organic — over balance | `request.amount` ≥ `10000` | `^[1-9]\d{4}` | `0009` Not-Enough-Balance |
| Organic — zero amount | `request.amount` = `0`, `0.0`, `0.00` | `^0+(\.0{1,2})?$` | `0160` Invalid-Amount |
| Organic — short IBAN | `beneficiaryAccountNo` PK-prefixed, shorter than 24 chars | `^PK\d{2}[A-Za-z0-9]{10,17}$` | `0212` Invalid-IBAN-Length |
| Organic — bad corridor | `region` / `accountType` / `toCurrency` header or field the gateway does not serve | — | `0011` Transaction-Not-Allowed |
| Organic — bad bank | `bankCode` not in the lookup | — | `0103` Invalid-Bank-Indentification |
| Stamped on account | `beneficiaryAccountNo` / `customerAccount` ending in the code | `.*NNNN$` | `0010` `0050` `0051` `0081` `0083` `0084` `0086` `0090` `0091` `0103` `0123` `0124` `0125` `0163` `0164` `0212` `0213` `0303` `0304` `0305` |
| Stamped on reference | `request.reference` ending in the code | `.*NNNN$` | Every remaining documented code |

**Merchant balance:** `/balance-data` reports `9999.00` available (`500.00` on hold, `10499.00` total). The over-balance threshold is derived from it, so the gateway cannot contradict itself.

**Codes that can never be a fixture** (`NEVER_TESTCASE_CODES`): `0092`, `0100`, `0211`. These are answered *before* testcase matching by param validation, so configuring them as testcases would contradict what they mean.

| Validation code | Trigger | Message |
|---|---|---|
| `0211` Simpaisa-RM | A mandatory field is absent | "resource is mandatory" |
| `0092` Simpaisa-FD | A field is present but malformed, with no field-specific code | "FIELD ERROR" |

### 4.4 Disbursement — magic parameter map

| Tier | Selector | Region | Codes reached |
|---|---|---|---|
| Organic — zero amount | `$.amount` = `0` | PK | `0002` Invalid-Amount |
| Organic — zero amount | `$.amount` = `0` | BD | `0160` Invalid-Amount |
| Organic — over balance | `$.amount` ≥ `10000` | BD only | `0009` Not-Enough-Balance (PK documents no equivalent) |
| Organic — short IBAN | PK-prefixed account under 24 chars | BD only | `0212` Invalid-IBAN-Length |
| Organic — malformed field | Any of name / email / dob / gender / account / signature | PK | That field's own code — PK's table is one code per field (`0044`–`0054`) |
| Organic — future date range | `fromDate` starting next century | Both | The empty result set |
| Stamped on account | `customerAccount` ending in the code | PK | `0050` `0083` `0090` `0097` `0103` |
| Stamped on account | `customerAccount` ending in the code | BD | `0010` `0050` `0051` `0081` `0090` `0103` `0212` `0305` |
| Stamped on reference | `$.reference` ending in the code | Both | Every remaining code |

> **`region: BD` must be sent to reach a BD code.** The same number means different things in the two tables — `0051` is Invalid-Account-Type in PK but Account-Blocked in BD. BD testcases sit in a higher priority band and require the header.

**On `PUT /{merchantId}/disbursements/initiate` there is no `amount` handle.** An amount of zero there is a documented *cancellation*, not an invalid amount.

**`GET` and `inquire` carry no per-state fixtures.** Both report the stored payout. The six states are driven through `POST /{merchantId}/transaction/state` (§3.2.4). The **list** endpoint keeps its state fixtures — a filtered list demonstrates a filter, not an answer about one payout.

### 4.5 Unified Aggregator — magic parameter map

| Selector | HTTP | Outcome |
|---|---|---|
| *(nothing — default)* | `201` | AcceptedSettlementInProcess |
| `RequestedSettlementCycle` = `T+1` or `T+2` | `201` | Pending — awaiting Collection leg |
| `InstructedAmount` ≥ `10,000` | `201` | Pending — compliance review |
| `InstructedAmount` ≥ `1,000,000` | `422` | Consent does not cover amount |
| `EndToEndIdentification` ending `rejected` | `201` | Rejected (business decline) |
| `CollectionChannel` = `Card` | `201` | 3DS challenge |
| `CollectionChannel` = `Bank` | `201` | Bank collection |
| `Authorization: Basic …` | `401` | Wrong credential scheme |
| `x-jws-signature` with no `..` segment | `401` | Not a detached JWS |
| `Operation` = `Reverse` | `403` | Consent scope excludes it |
| `Idempotency-Key` ending `dead` | `409` | Key reused with a different payload |
| `ConsentId` ending `expired` | `422` | Consent expired |
| `QuoteIdentification` ending `expired` | `422` | FX quote expired |
| Absent or malformed field | `400` | Produced by param validation, not a fixture |

**3DS limitation:** the `response.redirect` URL is well-formed but **unserved**. Server-to-server flows work end to end; the browser challenge leg is not walkable.

### 4.6 Indeterminate codes and the transaction-record rule

**This is the most important behavioural contract in the sandbox.**

| Class | Meaning | Transaction row written? | `transactionId` returned? | Client obligation |
|---|---|---|---|---|
| **Success** | The call succeeded | Yes | Yes | Settle the order |
| **Indeterminate** | The outcome is not yet known and **money may have moved** | **Yes** (`Pending` / in-flight) | **Yes** | Do **not** show a failure. Do **not** re-fire. Resolve via inquire or postback. |
| **Failed** | Terminal failure | **No** | **No** | Safe to show a failure. Nothing to reconcile. |

An **unrecognised** code is classified INDETERMINATE, never FAILED — the safe reading of a code that cannot be classified is that the outcome is unknown.

| Product | Indeterminate codes |
|---|---|
| Collection | `0007` `0018` `0037` `0094` `9999` |
| Remittance | `0005` `0087` `0094` `0104` `0109` `0110` `0117` `0120` `0161` `0208` `0209` `0305` |

> A fixture answering `0007` that left no trace would teach the opposite of the rule. The sandbox therefore *records* an in-flight row for every indeterminate code, so your reconciliation path is exercised, not just documented.

**Remittance in-flight state per indeterminate code:** `0005` → `in_process`, `0161` → `on_hold`, everything else → `stuck`.

**Remittance state overrides code.** A terminal *state* wins over an indeterminate code — a returned payment is finished even though `0305` is indeterminate at code level.

### 4.7 Stateful sequences — the cases with no magic value

These outcomes are deliberately given **no fixture**, because a fixture would let them pass without the sequence actually working. Drive them by building real state.

| Outcome | Code | How to drive it |
|---|---|---|
| Token not found | `0036` | `direct-payment` with a well-formed `sourceId` the store never issued |
| Token expired / revoked | `0028` | `finalize` or `verify` → `delink` → `direct-payment` |
| Invalid token (blank) | `0034` | `direct-payment` with a blank or absent `sourceId` — rejected before the store |
| Wrong merchant's token | `0003` | Mint with MID A, charge with MID B |
| Transaction not found | `0090` | Inquire an id that was never created, or one belonging to another merchant |
| Consent still pending | `0037` | Launch `/jc/registrationfull`, abandon, then `finalize` |
| Customer declined | `0091` | Click "Not now" on the hosted page, then `finalize` |
| Registration failed | `0012` | Three malformed OTPs on the hosted page, then `finalize` |
| No registration behind verify | `0042` | Tokenizing `verify` with a `userKey` no `initiate` registered |
| MSISDN changed mid-transaction | `0025` | `initiate` with one msisdn, `verify` with another |
| Wrong flow | `0015` | Call another flow's sequence with a provisioned MID |
| Duplicate remittance reference | `0116` | Re-send a `reference` this merchant already used |
| Unregistered `remitReference` | `0163` | `remit-initiate` quoting a `remitReference` never created |
| Refund already exists | `0134` | Refund the same transaction twice |
| Refund over amount | `0137` | Refund more than the original |

**The documented three-way token boundary** — `0034` blank → `0036` never issued → `0028` delinked — is a genuine end-to-end sequence, which is the only form in which it proves anything.

### 4.8 Synthetic fixture exemptions

A testcase carrying a `source_tag` (the generated per-code QA fixtures) **bypasses** the stateful checks, so the full documented code table stays drivable from Postman without building real state first.

| Check | Fixtures exempt? |
|---|---|
| Wallet token store | **Yes** |
| `refund_validate` | **Yes** |
| Collection flow check (`0015`) | **Yes** |
| Remittance `reference_validate` (`0116` / `0163`) | **Yes** |
| `remit_customers` registration | **Yes** |
| Collection inquire status lookup | **Yes** |
| **Remittance `inquire`** | **No** — the one endpoint with no exemption |
| **State control endpoints** | **No** — the state *is* the point |

### 4.9 Token lifecycle constants

| Key | Value |
|---|---|
| Token lifetime | `365` days from issue |
| Early revocation | `delink` brings `expires_at` forward to the moment of the delink |
| Expired vs revoked | Both answer `0028` Token-Expired — the same code, deliberately |
| Re-finalize an order | Returns **the same** `sourceId`. One consent never yields two tokens. |
| Two merchants, one wallet | Two independent tokens. Neither can use the other's. |
| Token store cleanup | `expires_at` is deliberately **not** a TTL index — an expired token must survive to answer `0028` rather than becoming a misleading `0036`. |

### 4.10 Response delay simulation

| Mechanism | Where configured | Effect |
|---|---|---|
| Synchronous delay | `testcase.response.delay_ms` | The mock sleeps before responding. Applies per testcase. Not re-applied on an idempotent replay. |
| Asynchronous settlement delay | Hook `interval_minutes` | How long a `Pending` transaction waits before its success callback fires. See §5.4. |
| On-demand resolution | Control endpoints (§3.1.7, §3.2.4, §3.3.5) | Immediate. Bypasses the timer entirely. |

---

## 5. Webhook and Postback Specification

### 5.1 Lifecycle events

Every product lifecycle finishes **out of band**. Two mechanisms produce that second half, and **both send the same document** — a merchant cannot tell them apart.

| Half | Mechanism | Trigger |
|---|---|---|
| The **happy** half | Scheduled hook (APScheduler in admin-service) | A timer |
| **Everything else** | Declared through the gateway control endpoints | An API call, answered immediately |

#### 5.1.1 Collection lifecycle

| Status | Terminal | Notified | How it is reached |
|---|---|---|---|
| `Pending` | No | No | Initial status of any recorded payment |
| `Initiated` | No | No | Sent to the payment channel |
| `Success` | Yes | **Yes** | `Col-Mark-Success` hook (`Pending → Success`) |
| `Failed` | Yes | **Yes** | `POST /v3/transaction/fail` |
| `RefundSubmitted` | No | No | `POST /v3/transaction/refund` answering `0135` |
| `Refunded` | Yes | **Yes** | `Col-RefundSubmitted-to-Refunded` hook |
| `RefundFailed` | Yes | **Yes** | `POST /v3/transaction/refund/fail` |

Allowed transitions: `Pending → {Initiated, Success, Failed}` · `Initiated → {Success, Failed}` · `Success → RefundSubmitted` · `RefundSubmitted → {Refunded, RefundFailed}`.

> **`PendingToFail` is retired.** It was never a platform status. Rows written before the change map to `Pending`.

**Authorisation interlock:** the success hook skips every row still `verified: false`. A `verify` answering `0000` **or** `0037` marks the row verified — those two codes are `VERIFY_ACCEPTED_CODES`. `0007`, `0018`, `0094`, and `9999` are indeterminate too but are deliberately **not** in that set: they describe the channel failing to answer, which says nothing about what the customer did.

#### 5.1.2 Remittance lifecycle

| Event | Notified | How it is reached |
|---|---|---|
| `in_process → remitted` | **Yes** | `Remit-InProcess-to-Remitted` hook, every 10 minutes |
| Any of the other eight states | `on_hold`, `rejected`, `reversed` only | `POST /{merchantId}/transaction/state` |

The scheduled resolver writes the status back **only after** the send succeeds. Writing first would mark a remittance remitted that its merchant was never told about, and the hook's own `in_process` filter would then never look at it again.

#### 5.1.3 Disbursement lifecycle

| Event | Notified | How it is reached |
|---|---|---|
| Any of the six states | `on_hold`, `disbursed`, `rejected` only | `POST /{merchantId}/transaction/state` — **no scheduled resolver exists** |

### 5.2 Postback URL resolution

The target is the merchant's stored `postback_url`, resolved identically by both senders:

| Stored value | Resolves to |
|---|---|
| `https://yourshop.com/hooks` | Used as-is |
| `omar.requestcatcher.com` (host-like: contains a dot or a `host:port`) | `https://omar.requestcatcher.com` |
| `localhost:9000` | `http://localhost:9000` (http for `localhost`, `127.0.0.1`, `::1`) |
| `hookcollection` or `/hooks/postback` (path-like) | `{WEBHOOK_POSTBACK_BASE_URL}/hookcollection` |
| *(empty)* | No callback is sent. The response reports `postbackReason`. |

**Built-in test receiver:** `ANY /hookcollection` answers `{"received": true}`. Point a merchant's `postback_url` at it to confirm delivery without standing up your own listener.

### 5.3 Delivery, retry, and backoff policy

Two senders with **deliberately different** retry policies.

| Property | Scheduled hooks (admin-service) | Gateway-declared (mock-service) |
|---|---|---|
| Transport | `POST`, `Content-Type: application/json` | `POST`, `Content-Type: application/json` |
| Timeout | `10 s` (`HOOK_WEBHOOK_TIMEOUT_SECONDS`) | `10 s` (`TIMEOUT_SECONDS`) |
| Max attempts | `3` (`HOOK_SEND_MAX_ATTEMPTS`) — **in total, across runs**, per `(hook_id, transaction_id)` | **`1` — no retry** |
| Backoff | Exponential: `1 s`, then `2 s` (`HOOK_SEND_RETRY_BACKOFF_SECONDS × 2^(attempt-1)`) | N/A |
| Retryable | Transport error, `429`, any `5xx` | N/A |
| **Not** retryable | Any other `4xx` — the receiver is saying "this request is wrong" | N/A |
| Give-up behaviour | Budget spent → the postback is **abandoned** and never attempted again. The last failure row is flagged `abandoned`. | Caller re-drives the control call if desired |
| Deduplication | A successful `webhook_logs` row for `(hook_id, transaction_id)` suppresses all further sends | None — each control call delivers once |
| Ordering vs. state write | State written **after** a successful send | State written **before** the send |
| Ledger | `webhook_logs` | `webhook_logs`, with `hook_id: "gateway"` |

**Why the gateway does not retry:** the caller is holding an HTTP request open and wants the answer. A retry loop would turn a control call into a multi-second hang, and a merchant driving a state change can simply drive it again.

**Why the write orders differ:** the hooks write back only after a successful send, because a failed send must leave the transaction where their next cycle will find it. The control endpoints have no next cycle, and a caller told "the state changed" must find it changed. A callback that then bounces is reported, not undone — a real platform whose IPN failed still moved the money.

**Success criterion:** HTTP `2xx`. Anything else is a failure. Respond `200` fast; do your processing asynchronously.

### 5.4 Scheduled hook registry

| Hook name | Product | From → To | Interval | Lookback | Payload source |
|---|---|---|---|---|---|
| `Col-Mark-Success` | Collection | `Pending` → `Success` | Per-hook config | Per-hook config | `product` |
| `Col-RefundSubmitted-to-Refunded` | Collection | `RefundSubmitted` → `Refunded` | `5` min | `24` h | `product` |
| `Remit-InProcess-to-Remitted` | Remittance | `in_process` → `remitted` | `10` min | `24` h | `product` |

| Config key | Meaning |
|---|---|
| `interval_minutes` | How often the hook scans. A transaction created just after a cycle waits up to one full interval. |
| `transactions_lookback_hours` | How far back a scan looks. Re-sending is prevented by the ledger, not by a narrow window. |
| `payload_source: "product"` | The body is the product line's own documented callback, built from the transaction row — identical to what the control endpoints send. |

### 5.5 Callback payload schemas

#### 5.5.1 Collection — payment IPN

Announced for `Success` and `Failed`.

```json
{
  "status": "0000",
  "message": "Success",
  "msisdn": "03001234567",
  "operatorId": 100007,
  "merchantId": "2000010",
  "transactionId": "95190001",
  "amount": 100.0,
  "createdTimestamp": "2026-08-10 09:14:09.0",
  "updatedTimestamp": "2026-08-10 09:19:22.0",
  "userKey": "ORDER-10432",
  "transactionType": "0"
}
```

#### 5.5.2 Collection — refund IPN

Announced for `Refunded` and `RefundFailed`. **This is a different document, not the same one with different values.**

```json
{
  "message": "Success",
  "status": "0000",
  "createdDateTime": "2026-08-10 09:14:09.561",
  "userKey": "ORDER-10432",
  "transactionId": 95190001,
  "merchantID": 2000010,
  "refundAmount": 100.0,
  "operatorId": 100007,
  "mobileNo": "03001234567",
  "updateDateTime": "2026-08-11 11:02:41.318"
}
```

**Field-name divergence between the two Collection callbacks — reproduce it, do not normalise it:**

| Concept | Payment IPN | Refund IPN |
|---|---|---|
| Subscriber number | `msisdn` | `mobileNo` |
| Merchant | `merchantId` | `merchantID` *(capital D)* |
| Amount | `amount` | `refundAmount` |
| Created time | `createdTimestamp` (`…09.0`) | `createdDateTime` (`…09.561`) |
| Updated time | `updatedTimestamp` | `updateDateTime` |

**Status → code mapping in callbacks:** `Success` → `0000` · `Failed` → `0012` · `Refunded` → `0000` · `RefundFailed` → `0012`. An explicit `statusCode` on a control call overrides the default.

#### 5.5.3 Remittance — state-change postback

```json
{
  "status": "0000",
  "message": "Success",
  "reference": "007c74d5-b696-48d9-860a-65c0120a75e6",
  "customerReference": "REF-0001",
  "currency": "PKR",
  "amount": 5500.0,
  "remittedAmount": 5500.0,
  "deductedAmount": 5500.0,
  "issueDate": "2024-05-15 12:41:23",
  "remittedDate": "2024-05-15 14:02:11.482",
  "state": "remitted",
  "comment": "Successfully remitted"
}
```

| Field | Description |
|---|---|
| `reference` | **The platform `uuid`** — the id inquire reports as `uuid`. |
| `customerReference` | **Your** merchant reference. **Reconcile on this.** |
| `state` | The documented state reached. Decide on this, not on `status`. |
| `comment` | `"Successfully remitted"` for `remitted`; otherwise the status code's own message. |

State → default code: `in_process`/`published`/`in_review`/`aml_review`/`stuck` → `0005` · `on_hold` → `0009` · `remitted` → `0000` · `rejected`/`reversed` → `0011`. An explicit `statusCode` wins.

#### 5.5.4 Disbursement — state-change postback

```json
{
  "status": "0000",
  "message": "SUCCESS",
  "reference": "REF-0001",
  "customerReference": "CUST-4471",
  "uuid": "ac5c93b4-00f2-38bb-bf19-f66c5e291c41",
  "currency": "PKR",
  "actualAmount": 20.46,
  "disbursedAmount": 20.46,
  "deductedAmount": 20.46,
  "issueDate": "2023-07-27",
  "disbDate": "2023-07-27",
  "state": "disbursed",
  "comment": "Successfully Disbursed.",
  "customerName": "John Doe",
  "customerAccount": "BBBBAAAAAAAAAAAAAA",
  "updateDateTime": "2023-07-27 11:02:41.318"
}
```

| Field | Description |
|---|---|
| `reference` | **Your** payout key. |
| `customerReference` | The registered beneficiary reference. |
| `uuid` | The platform id, minted on acceptance. |
| `disbDate` | Populated **only** for a completed payout. Empty otherwise — reporting today's date would assert money moved. |
| `status` | From the payout's **own region table**. `on_hold` is `0000` in PK and `0009` in BD. |

> **Note on provenance:** the pay-out documentation publishes no sample callback payload, unlike Collection and Remittance. This shape is derived from the documented *Get Disbursement* object plus the standard status/message envelope. If Simpaisa publishes a sample, `product_reference/disbursement.py` is the single place to correct.

### 5.6 Receiver implementation checklist

| # | Requirement | Why |
|---|---|---|
| 1 | Accept `POST` with `Content-Type: application/json` | Both senders use it |
| 2 | Return `2xx` quickly; process asynchronously | Non-`2xx` is a failure; the 10 s timeout is real |
| 3 | Never return `4xx` for a transient problem | `4xx` is **not** retried — the postback is abandoned after the budget is spent |
| 4 | Return `429` or `5xx` if you genuinely need a retry | These are the only retryable classes |
| 5 | Be idempotent on `transactionId` | Retries can deliver the same event more than once |
| 6 | Handle **both** Collection callback shapes | The refund IPN uses different field names (§5.5.2) |
| 7 | Decide on `state` (Remittance/Disbursement) or `status` (Collection) | Not on `message` |
| 8 | Reconcile Remittance on `customerReference` | `reference` is the platform uuid, not your key |
| 9 | Expect no callback for non-Postback states | Five Remittance and three Disbursement states change silently |
| 10 | Verify delivery in the dashboard's **Webhook Logs** | Scheduled and gateway-declared deliveries appear side by side |

---

## 6. Troubleshooting Matrix

### 6.1 Collection — code to resolution

| Code | Message | Likely cause | Merchant resolution |
|---|---|---|---|
| `0000` | Success | — | Settle the order. |
| `0001` | Invalid-Operator | `operatorId` is not `100007` or `100008`, or a retired channel was used | Send `100007` (Easypaisa) or `100008` (JazzCash). Confirm the header and body values match. |
| `0002` | Invalid-Product/Amount | Amount blank, zero, or more than 2 decimals | Send a non-zero amount with ≤2 decimals. |
| `0003` | Invalid-Merchant | MID is not 7 digits, or is not provisioned; **or** the token belongs to another merchant | Confirm the MID with your account manager. On `direct-payment`/`delink`, confirm the `sourceId` was minted by this MID. |
| `0004` | Invalid-Value | A field failed validation with no field-specific code | Check the failing field named in `message`. |
| `0005` | Invalid-Call | Malformed request; **or** on the hosted page, this wallet is already linked | Check the payload shape. For linking, delink the existing token first. |
| `0006` | Channel-Rejected-Transaction | Wallet channel refused before processing | Terminal. Show a failure and let the customer retry. |
| `0007` | No-Response-From-Operator | ⚠️ **Indeterminate** — channel timed out | **Do not re-fire.** Inquire until resolved. |
| `0008` | Invalid-Account | Operator rejected the account on lookup | Ask the customer to confirm the wallet number. |
| `0009` | Not-Enough-Balance | Customer's wallet balance is too low | Ask the customer to top up. |
| `0010` | OTP-Expired | OTP was correct but stale | Restart from `initiate` to issue a fresh OTP. |
| `0011` | Invalid-OTP | OTP is wrong, malformed, or **absent when the flow requires one** | Re-prompt the customer. Confirm you are sending `otp` on an OTP Flow verify. |
| `0012` | Transaction-Failed | Generic downstream failure; also a hosted-page registration that failed | Terminal. Show a failure. |
| `0015` | Invalid-Flow | This MID is not provisioned for the sequence you called | Confirm the MID's flow (OTP / Non-OTP / Tokenization) with your account manager. Do not retry — this is provisioning, not payload. |
| `0016` | Threshold-Exceeded | Cumulative or velocity limit hit | Wait for the limit window, or request a limit increase. |
| `0018` | Request-In-Progress | ⚠️ **Indeterminate** — a duplicate request arrived | **Do not re-fire.** Inquire on the original. |
| `0019` | Invalid-UserKey | `userKey` absent, blank, or whitespace-only | Send a non-blank order reference. |
| `0020` | Channel-Auth-Failed | Simpaisa could not authenticate to the wallet | Platform-side. Raise with support. |
| `0021` | Channel-Failed-Transaction | Channel reported a failed transaction | Terminal. Show a failure. |
| `0023` | Method-Not-Allowed | This MID is not enabled for this operation | Provisioning. Contact your account manager. |
| `0025` | Invalid-Mobile-No | `msisdn` is not 10 or 11 digits; **or** verify quoted a different subscriber than initiate registered | Send `03xxxxxxxxx` or `3xxxxxxxxx`. On an OTP verify, send the same number as the initiate. |
| `0026` | Operator-Disabled | A real operator is not enabled for this MID | Provisioning. Contact your account manager. |
| `0027` | Amount-Beyond-Limit | Amount exceeds the MID's per-transaction limit | Reduce the amount or request a limit increase. |
| `0028` | Token-Expired | Token was delinked, or its year elapsed | Re-link the wallet. Do not retry with the same `sourceId`. |
| `0033` | Channel-Invalid-Call | Channel deemed the call invalid | Terminal. Raise with support if reproducible. |
| `0034` | Invalid-Token | `sourceId` is blank or absent | Send the stored `sourceId`. Distinct from `0036` — this never reached the store. |
| `0036` | Token-Not-Found | Well-formed token the store never held | The token is fabricated or from another environment. Re-link. |
| `0037` | Transaction-Pending | ⚠️ **Indeterminate** — and the **expected** answer of an accepted one-time payment | Not an error. Inquire, or wait for the postback. **Never re-send.** |
| `0042` | Record-Not-Found | No registration behind a tokenizing `verify`/`finalize` | Run `initiate` (Easypaisa) or the hosted page (JazzCash) first, with the same `userKey`/`orderId`. |
| `0043` | Invalid-Account-Number | Account number failed validation | Correct the account number. |
| `0054` | Invalid-Signature | `signature` absent, blank, or generated with an unpaired key | Confirm you are signing with the key registered for this MID. |
| `0073` | No-Threshold-Found | No threshold configured for this MID/operator pair | Provisioning. Contact your account manager. |
| `0087` | No-Active-Subscription-Found | Customer has no active subscription | Terminal for subscription flows. |
| `0088` | Invalid-Transaction-Type | `transactionType` is not `0` or `8` | Send `"0"` for a payment, `"8"` for linking. |
| `0089` | Transaction-Cancelled | Cancelled in flight | Terminal. |
| `0090` | Transaction-Not-Found | No such transaction, **or** it belongs to another merchant | Confirm the `transactionId`/`userKey` and that the MID matches the one that created it. |
| `0091` | User-didn't-approve | Customer declined in the wallet app or on the hosted page | Terminal. Offer to retry from the start. |
| `0093` | Transaction-Initiation-Failed | Failed before the channel was reached | Safe to retry once. |
| `0094` | Transaction-In-Progress | ⚠️ **Indeterminate** | **Do not re-fire.** Inquire on the existing transaction. ⚠️ Known conflict: refund answers `0094` as *Invalid-Type*. |
| `0095` | Otp-Not-Entered | Customer abandoned before entering the OTP | Terminal, and **no postback is sent**. Time the order out and reconcile. |
| `0097` | Invalid-Transaction-Id | `transactionId` absent on refund, or neither identifier on inquiry | Send `transactionId`, or `userKey` on inquiry. |
| `0098` | Otp-Threshold-Exceeded | OTP attempt limit tripped | Restart from `initiate`. |
| `0106` | Merchant-not-allowed | MID exists but lacks the entitlement for this feature | Request the package (Wallets / Wallet Tokenization / Cards / Hosted Page). |
| `0134` | Refund-Request-Already-Exists | A refund already exists for this transaction | Inquire the existing refund. Do not re-submit. |
| `0135` | Refund-Request-Submitted | **Success** for refund | Wait for the refund IPN. |
| `0137` | Amount-Greater-Than-Transaction-Amount | Refund exceeds the original | Reduce the refund amount. |
| `0138` | Amount-Exceeds-Total-Amount-In-Process | Refund exceeds the total in process | Reduce the refund amount. |
| `0140` | Invalid-Transaction-Date | `transactionDate` is not `YYYY-MM-DD` or is out of range | Send the original transaction's date. |
| `9999` | System-Failure | ⚠️ **Indeterminate** — unhandled internal failure | **Do not re-fire.** Inquire, then raise with support. |

### 6.2 Remittance — code to resolution

| Code | Message | Cause | Merchant resolution |
|---|---|---|---|
| `0000` | Success | Accepted, state `in_process` | Poll inquire or wait for the postback. |
| `0005` | Pending | ⚠️ Indeterminate — in flight | Inquire. Do not re-send. |
| `0009` | Not-Enough-Balance | Amount exceeds the merchant pre-funded float | Top up. Safe to retry after. |
| `0010` | Account-Not-Found | Beneficiary account does not exist | Correct the account number. |
| `0011` | Transaction-Not-Allowed | Unserved corridor (`region`/`accountType`/`toCurrency`), **or** no remittance found for the reference | Check the `region` header and account type. On inquire, confirm the reference. |
| `0050` | Invalid-Account | Account number malformed | Match `^[A-Za-z0-9]{8,34}$`. |
| `0051` | Account-Blocked | Beneficiary account is blocked | Terminal. Beneficiary must contact their bank. |
| `0081` | Account-Limit-Exhaused | Beneficiary limit exhausted | Retry in the next limit window. |
| `0090` / `0124` | Account-Inactive | Beneficiary account inactive | Terminal. ⚠️ Two codes share this message. |
| `0092` | Simpaisa-FD | A field is present but malformed with no field-specific code | Fix the field named in `message`. Never a testcase. |
| `0103` | Invalid-Bank-Indentification | `beneficiaryBankId`/`bankCode` not in the lookup | Call `/banks/listByAccountType` and use a listed id. |
| `0116` | Simpaisa-DT | **Duplicate `reference`** for this merchant | Use a fresh reference. Exempt when carrying a `remitReference`. |
| `0160` | Invalid-Amount | Amount is zero or malformed | Send a positive amount. |
| `0163` | Simpaisa-BNR | `remitReference` names a registration that never happened | Call `register-remit-info` first, and quote its reference. |
| `0211` | Simpaisa-RM | A mandatory field is absent ("resource is mandatory") | Add the field named in `message`. Never a testcase. |
| `0212` | Invalid-IBAN-Length | PK-prefixed account is not 24 characters | Send a full 24-character PK IBAN. |
| `0301` | Transection-Not-Allowed | Not allowed for this corridor | ⚠️ Differs from `0011` only by a spelling typo. Match on the code. |
| `0305` | Customer-Bank-Unreachable | ⚠️ Indeterminate — beneficiary bank unreachable | Inquire. Do not re-send. |
| `0087` `0094` `0104` `0109` `0110` `0117` `0120` `0161` `0208` `0209` | *(various)* | ⚠️ **Indeterminate** | An in-flight row exists. Inquire until it resolves. Never re-send. |
| Any `Simpaisa-*` code | Opaque switch passthrough | The partner switch returned something with no merchant-actionable meaning | Classify via `outcome_for()`. If indeterminate, inquire. Otherwise treat as terminal and raise with support. |

### 6.3 Disbursement — code to resolution (Pakistan)

| Code | Message | Cause | Merchant resolution |
|---|---|---|---|
| `0000` | SUCCESS | Accepted, state `published` | Poll `GET`/`inquire`, or wait for the postback. |
| `0002` | Invalid-Amount | Amount zero or malformed | Send a positive amount, ≤2 decimals. |
| `0005` | Invalid-Call | Malformed request | Check the payload shape. |
| `0044` | Invalid-Ref | `reference` malformed, **or** no payout found for it | Match `^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$`. On inquire, confirm the reference. |
| `0045`–`0049` | Invalid-Customer-* | Name / contact / email / dob / gender malformed | Correct the named field. PK's table is one code per field. |
| `0050` | Invalid-Customer-Account | Account number malformed | Match `^[A-Za-z0-9]{8,34}$`. |
| `0051` | Invalid-Account-Type | `accountType` is not `BA` or `DW` | Send `BA` or `DW`. ⚠️ In BD, `0051` means Account-Blocked. |
| `0052` | Invalid-Destination-Bank | `destinationBank` not in the list | Call `GET /{merchantId}/banks`. |
| `0053` | Invalid-Customer-Reference | `customerReference` malformed | Same pattern as `reference`. |
| `0054` | Invalid-Signature | Signature absent or not `^[A-Za-z0-9+/=_-]{8,}$` | Send a base64-safe signature ≥8 characters. |
| `0055` | Reference-Already-Exists | Duplicate `reference` | Use a fresh reference. |
| `0056` | Customer-Does-Not-Exists | `customerReference` names no registered beneficiary | Call `register-customer` first. |
| `0057` | Invalid-Merchant | MID not provisioned | Confirm the MID. |
| `0083` | Account-Limit-Exhausted | Beneficiary limit exhausted | Retry in the next window. |
| `0090` | Account-Inactive | Beneficiary account inactive | Terminal. |
| `0097` | Customer-Bank-Unreachable | Beneficiary bank unreachable | Retry later. |
| `0103` | Invalid-Bank-Identification | Bank id not recognised | Use a listed bank. |
| `0119` | Transection-Not-Allowed | Corridor or operation not permitted; also the `rejected` state's default code | Check the `region` header and the payout's state. |
| `9999` | System-Failure | Internal failure | Inquire, then raise with support. |

**Bangladesh** uses a separate ~60-code table selected by `region: BD`. Named codes there: `0009` Not-Enough-Balance · `0010` Account-Not-Found · `0011` Transaction-Not-Allowed · `0050` Invalid-Account · `0051` Account-Blocked · `0081` Account-Limit-Exhaused · `0090` Account-Inactive · `0103` Invalid-Bank-Indentification · `0160` Invalid-Amount · `0212` Invalid-IBAN-Length · `0305` Customer-Bank-Unreachable. All remaining BD codes are opaque `Simpaisa-*` switch passthroughs.

### 6.4 Symptom to resolution — non-code failures

| Symptom | Root cause | Resolution |
|---|---|---|
| Every request answers `0003 Invalid-Merchant` | `merchantId` is still the `REPLACE_WITH_SEEDED_MID` placeholder, or the MID is not seeded | Obtain a real 7-digit provisioned MID before sending anything. |
| A working call starts answering `0015 Invalid-Flow` | The MID was moved to a different flow package | One MID drives one flow. Use three MIDs to exercise all three Collection flows. |
| Happy-path request lands on an error fixture | The `userKey` or `orderId` ends in 4 digits that match a code | End organic references in a **non-digit** (e.g. suffix `-OK`). |
| `direct-payment` answers an unexpected code | The `version` header is not `3.0` | Send `version: 3.0` for normal traffic. `3.NNN` selects a fixture. |
| Tokenization folder passes once, then fails | A live token already exists for that merchant/subscriber pair | Mint a fresh msisdn per run, or `delink` first. |
| `HTTP 404` with the product's not-allowed code | No gateway, endpoint, or testcase matched | Check the path, method, and gateway prefix against §2. |
| Response is stale after a configuration change | mock-service is serving its cached config | `POST /reload` on mock-service, or restart it. |
| No callback ever arrives | The merchant has no `postback_url`, or the target is unreachable | Check `postbackReason` in the control-call response, and the dashboard's **Webhook Logs**. Point at `/hookcollection` to isolate. |
| Callbacks stop arriving for one transaction | The 3-attempt budget was spent; the postback is `abandoned` | Fix the receiver, then re-drive the state via a control endpoint. |
| Receiver gets no retry after returning `400` | `4xx` is deliberately not retried | Return `429` or `5xx` when you need a retry. |
| Refund callback fields do not match your parser | You are parsing the payment IPN shape | The refund IPN is a different document (§5.5.2). |
| Inquire and the initiate response disagree | You are reading a synthetic fixture, not the store | Remittance inquire never uses fixtures. On Collection, drop the magic suffix. |
| `x-jws-signature` rejected with `401` on Unified | The value has no `..` detached-payload separator | Send a real detached JWS. Only the shape is checked. |

---

## 7. Onboarding Checklist

| # | Step | Verification |
|---|---|---|
| 1 | Confirm the gateway is seeded and mock-service has reloaded | `GET /health` returns `{status, configs_loaded, uptime}` |
| 2 | Obtain a real 7-digit provisioned MID per product | Any request answering `0003` means this is incomplete |
| 3 | Confirm which Collection flow the MID is on | OTP / Non-OTP / Tokenization — see §1.4. You need **three** MIDs to exercise all three. |
| 4 | Confirm the MID's `packages` cover the features you call | Otherwise `0106 Merchant-not-allowed` |
| 5 | Register a `postback_url` on the merchant record | Use `/hookcollection` first to isolate delivery from your own receiver |
| 6 | Implement the response envelope for each product | Flat (Collection) vs. signed `response`/`signature` (Disbursement, Remittance) — §1.8 |
| 7 | Integrate on the numeric `status` code, never on `message` | Messages are corrected in place without the code moving |
| 8 | Implement the indeterminate-code branch **before** the failure branch | `0037` on a Collection `verify` is the normal path, not an error — §4.6 |
| 9 | Implement both Collection callback shapes | Payment IPN and refund IPN differ in field names — §5.5 |
| 10 | Make your receiver idempotent on `transactionId` | Retries can redeliver — §5.6 |
| 11 | Keep organic references free of 4-digit code suffixes | Otherwise happy-path traffic lands on QA fixtures — §4.2 |
| 12 | Exercise the stateful sequences, not just the fixtures | `0034` → `0036` → `0028` is the proof that the token store works — §4.7 |
| 13 | Drive out-of-band outcomes through the control endpoints | Do not wait on a timer you do not control — §3.1.7, §3.2.4, §3.3.5 |
| 14 | Verify every callback in the dashboard's **Webhook Logs** | Scheduled and gateway-declared deliveries appear together |

---

## 8. Known Conflicts and Documented Deviations

Recorded rather than silently resolved. Each needs a product decision; none can be settled inside a mock without inventing documentation.

| # | Conflict | Detail | Impact on integration |
|---|---|---|---|
| 1 | Collection `0094` | Refund answers `0094` as *Invalid-Type*; the pay-in table assigns it *Transaction-In-Progress* | Branch on the endpoint, not the code alone. |
| 2 | Collection `0041` / `0043` | Both carried the message *Invalid-Account-Number* | Resolved by retiring `0041` with the Alfa channel. `0043` is now the only one. |
| 3 | Remittance `0090` / `0124` | Both published as *Account-Inactive* | Match on the code; the message cannot distinguish them. |
| 4 | Remittance `0213` / `0304` | Both published as *Simpaisa-IC* | As above. |
| 5 | Remittance `0011` / `0301` | *Transaction-Not-Allowed* vs *Transection-Not-Allowed* — same words, different spelling, different codes | A reliable source of confusion. Match on the code. |
| 6 | Remittance balance codes | `0009`, `0082`, `0125` all describe insufficient balance; the docs do not say whose | This platform reads `0009`/`0082` as the **merchant's** float and `0125` as the **customer's** account. This is an inference, not a documented rule. |
| 7 | JazzCash OTP length | The hosted page accepts 6 digits; `seeds/operators.py` and the REST `verify` constraint say 4 | Send 6 digits on the hosted page, 4 on `verify`. Worth reconciling upstream. |
| 8 | Disbursement callback shape | The pay-out docs publish no sample payload | The shape in §5.5.4 is derived from the *Get Disbursement* object. Treat as provisional. |
| 9 | Collection `0027` message | The Java enum spells it *Amount-Beyound-Limit*; the docs spell it *Amount-Beyond-Limit* | The mock uses the documented spelling. Match on the code. |
| 10 | Header/body `operatorId` equality | The mock validates each independently; it does not assert they are equal | Send them identical. The production behaviour on a mismatch is an open question. |

---

*Generated from the Minception monorepo, 2026-08-20. Regenerate after any seed change.*
