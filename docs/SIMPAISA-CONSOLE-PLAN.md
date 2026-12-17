# Rafiq → Simpaisa merchant console (MVP: Remittance)

## Context

Rafiq today does PK wallet Collection against a **mock** gateway. It has one `gateway_settings` row (3 MIDs, flow, base URL) and a server-only client ([src/lib/collection/client.ts](src/lib/collection/client.ts)). Every call is logged to `api_logs` (viewer at `/logs`), and there is a public webhook catcher. The goal is a merchant console that calls **real Simpaisa APIs**, starting with Remittance. That needs:
- multi-environment and multi-merchant config,
- RSA request signing with server-held keys, encrypted at rest,
- mutual-TLS transport,
- product tabs,
- one screen per Remittance API.

The work must be built so the remittance postback webhook, Collection and Disbursement can be added later without rework.

**Decisions taken:**
- Copy the GitBook docs into `docs/simpaisa/`.
- Keep `gateway_settings` for **mock Collection only**.
- Sign with the Java/C# single-hash variant by default, with a per-merchant switch.
- Make direct mTLS calls now, with an optional egress-proxy hook for a fixed IP later.

**Assumptions:**
- The console (Remittance, Configuration, keys) is **admin-only** (`profiles.is_admin`), like `/settings` and `/logs` today.
- Mutual SSL is optional in sandbox and required for production environments (docs: "only required for production").

## Source docs (commit 1)

Copy these from `E:\SourceCode\simpaisa-api-docs\data\gitbook-cache\pages` into `docs/simpaisa/`, with the GitBook "Agent Instructions" footer stripped:
- `remittance-apis/**`
- `platform-reference/{remittance,signature-samples,rsa-mutual-ssl,webhooks,idempotency,error-handling}.md`
- `getting-started/{environments,integration-checklist}.md`

Add a `docs/simpaisa/README.md`: an index, plus a **"Doc discrepancies"** list (see Open questions). Code comments cite these files.

## Data model (new migrations, all with RLS)

All new tables: RLS enabled; admin `select` policy via the existing `exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)` pattern; writes only through server routes using the secret-key client (same as `gateway_settings`).

| Migration | Tables |
|---|---|
| `0011_simpaisa_environments_merchants.sql` | **`simpaisa_environments`** (id, product `remittance\|collection\|disbursement`, region `PK\|BD\|EG`, kind `sandbox\|production`, label, base_url, is_preset, requires_mtls). **Seeded from the docs**: Remittance PK sandbox/prod (`sandbox.simpaisa.com` / `remit.commerceplex.com`), BD (`sandbox` / `bd.commerceplex.com`), EG sandbox only. Preset rows are read-only; custom rows are allowed. **`merchant_profiles`** (id, name, environment_id FK, merchant_id, operator_id nullable, region, header_mode default `remittance`, header_version default `3.0`, signature_variant `java\|prehashed` default `java`, remittance_flow `single\|double`, simpaisa_public_key_pem nullable for response verification, timestamps, updated_by). **`console_settings`** singleton (active_environment_id, active_merchant_profile_id; a check or trigger requires the merchant's environment to equal the active environment). |
| `0012_signing_keys.sql` | **`signing_keys`** (id, merchant_profile_id, label, public_key_pem, fingerprint_sha256, bits, source `generated\|imported`, is_active; partial unique index allowing one active key per merchant). **`signing_key_secrets`** (key_id PK/FK, ciphertext, iv, auth_tag, kek_version). **RLS on with no policies**, so not even admins can read it through PostgREST; `revoke all … from anon, authenticated`. |
| `0013_client_certificates.sql` | **`client_certificates`** (id, merchant_profile_id, cert_pem, chain_pem, subject, issuer, serial, not_before, not_after, fingerprint, is_active). **`client_certificate_secrets`** (cert_id, encrypted key PEM *or* encrypted PKCS#12 + encrypted passphrase, iv, tag, kek_version). Same policy-less lock-down. |
| `0014_remittances_and_log_context.sql` | **`remittances`** (id, merchant_profile_id, environment_id, reference unique per merchant, flow `single\|double`, stage `registered\|submitted`, amount, currency, purpose, beneficiary_bank_id, masked beneficiary account, remitter and beneficiary names, last_code, raw_state, final_state `pending\|remitted\|rejected`, uuid, last_inquired_at, created_by). The row is written **before** the initiate call, so a timeout is never lost; the future postback handler updates it. **`api_logs`** gains `product` and `merchant_profile_id` columns, indexed. |

`supabase/setup.sql` is regenerated after each migration, as its header requires.

## Modules (all `import "server-only"`)

- **`src/lib/crypto/vault.ts`**: AES-256-GCM `seal(plaintext, aad)` / `open(...)`.
  - Key comes from env `SIMPAISA_KEK` (base64, 32 bytes), with `SIMPAISA_KEK_VERSION` for rotation.
  - AAD = `table:row-id`, so a ciphertext can't be swapped onto another row.
  - A missing KEK fails closed with a clear configuration error.
- **`src/lib/simpaisa/config.ts`**: replaces `settings.ts` for Simpaisa.
  - `getActiveContext()` → { environment, merchant }, cached per request.
  - Raises `ConfigurationError`-style gaps (reuses the pattern in [src/lib/settings.ts](src/lib/settings.ts)).
- **`src/lib/simpaisa/keys.ts`**:
  - `generateKeyPair()` uses `crypto.generateKeyPairSync('rsa', {modulusLength: 2048})` and stores PKCS#8 private and SPKI public keys.
  - `importPrivateKey(pem)` accepts PKCS#1 or PKCS#8, normalises to PKCS#8, rejects keys under 2048 bits and derives the public key.
  - `exportPublicKey(id)` returns PEM.
  - `loadSigningKey(merchantId)` decrypts only inside the request.
- **`src/lib/simpaisa/certs.ts`**:
  - Parses uploads with `crypto.X509Certificate`.
  - Checks that the key matches the cert (`checkPrivateKey`), RSA ≥2048, a SHA-2 signature and the validity window, per [rsa-mutual-ssl.md].
  - Accepts a PEM cert+key or a `.p12`+passphrase.
- **`src/lib/simpaisa/signer.ts`**:
  - `serializeRequest(obj)` → one JSON string; those exact bytes are signed **and** sent.
  - The body is assembled as `{"request":<thatString>,"signature":"<b64>"}`, so serialisation can't drift between signing and sending.
  - `sign(str, key, variant)`:
    - `java`: `crypto.sign('sha256', utf8Bytes, key)`, i.e. RSASSA-PKCS1-v1_5 with a single hash.
    - `prehashed`: sign `sha256(bytes)` with SHA-256 again, which matches the PHP/Node/Python samples.
    - Output is base64.
  - `verifyResponse(rawText, simpaisaPubKey)` is best-effort. It extracts the raw `response` substring where possible and reports `verified | mismatch | absent | no-key`.
- **`src/lib/simpaisa/transport.ts`**:
  - Uses `node:https` with a per-merchant `https.Agent({cert,key | pfx,passphrase, minVersion:'TLSv1.2'})`, cached by cert id and fingerprint.
  - Connect timeout ~10s, total timeout ~25s.
  - Optional `SIMPAISA_EGRESS_PROXY_URL` support is designed as an HTTP CONNECT tunnel, so mTLS stays end-to-end. It ships as a stub that throws "not enabled" until it's needed.
  - Production environments refuse to send without an active client cert.
  - Every call goes through the existing `logApiCall` ([src/lib/api-logs.ts](src/lib/api-logs.ts)) with label `remittance.<op>`, product and merchant_profile_id.
  - Returns `{ preview: {method,url,headers,bodyText}, status, headers, rawText, json, durationMs }`.
  - A transport failure raises an `UnreachableError` and counts as **indeterminate**. Nothing is ever retried automatically, as in the Collection client.
  - Route handlers set `runtime = "nodejs"` and `maxDuration = 60`.
- **Redaction** ([src/lib/api-logs.ts](src/lib/api-logs.ts)):
  - Add `pem`, `passphrase`, `pfx` and `privatekey` (the last is already caught by "key").
  - **Mask** `remitterNationalId`, `beneficiaryNationalId` and `beneficiaryAccountNo` to their last 4 digits.
  - `signature` stays redacted in logs. The *screen* shows it, because a signature is not secret.
- **`src/lib/simpaisa/remittance/`**:
  - `types.ts` and `validate.ts` (zod, field lengths taken from the docs tables).
  - `codes.ts` holds the status-code table from [platform-reference/remittance.md].
  - `states.ts`:
    - `remitted` → **remitted**.
    - `rejected` → **rejected**.
    - `reversed` → **rejected**, flagged "reversed after remit".
    - `in_process`, `published`, `in_review`, `on_hold`, `stuck`, `aml_review` and anything unknown → **pending**.
    - For initiate: `0000`/`0005` → pending (accepted). A documented failure code → rejected at submission. Transport failure or an unknown code → pending (indeterminate).
  - `client.ts`: `getFxRate`, `listPurposes`, `registerRemitInfo`, `remitInitiate` (single or double body), `inquire`, `balance`, `listBanksPK(accountType?)`, `listBanksBD()`, `listBanksByCodeBD(code, routingNo?)`, `fetchAccountPK` (verify title).
  - Paths follow the docs (`/remittance/{merchantId}/…`). Headers: `Accept`, `Content-Type`, `mode`, `region`, `version`, from the merchant profile. Only POSTs carry a signature.

## API routes (admin-only, `requireAdmin()` + `handleRouteError` from [src/lib/api.ts](src/lib/api.ts))

- `/api/console/environments` (GET, POST custom, PATCH), `/api/console/active` (PUT). Every call names its product; nothing reads or writes across products.
- `/api/console/merchants` (CRUD), `/api/console/merchants/[id]/keys` (POST generate | import), `/api/console/keys/[id]` (PATCH activate, DELETE), `/api/console/keys/[id]/public.pem` (download).
- `/api/console/merchants/[id]/certificates` (POST multipart upload), `/api/console/certificates/[id]` (PATCH, DELETE).
- `/api/remittance/{fx-rate,purposes,register,initiate,inquiry,balance,banks,banks/[code],fetch-account}`. Each accepts `dryRun`, which builds and signs but doesn't send, and so powers the request preview. RSA PKCS#1 v1.5 is deterministic, so the preview and the sent body are byte-identical.
- No route ever returns a private key, an encrypted blob or a passphrase. The response types are explicit DTOs.

## Screens

- **Nav** ([src/app/layout.tsx](src/app/layout.tsx)): product tabs **Collection · Remittance · Disbursement**. Disbursement is a disabled "coming soon" tab. Collection's tab shows "mock" until real Collection exists, since real Simpaisa Collection is the "coming soon" part. The secondary nav sits under each product.
  - **Header badge**: active environment (sandbox/production in red) + merchant.
  - Footer copy updated.
- **Collection move**:
  - `/` → `/collection` (shop), `/subscriptions` → `/collection/plans`, `/orders[/id]` → `/collection/payments[/id]`, `/wallets` → `/collection/wallets`.
  - **Old URLs keep working** via `redirects()` in `next.config.ts` (non-permanent).
  - The **hosted return path `/pay/jc/return` and all `/api/*` routes do not move**, because they are registered with the gateway.
  - The ~18 internal links are updated, and `PROTECTED` in [src/middleware.ts](src/middleware.ts) is extended.
  - `/` becomes a small landing page that links to the products.
- **Settings, one page per product.** Collection and Remittance share no configuration and never appear on the same page.
  - `/collection/settings`: the mock Collection gateway form ([src/components/GatewaySettingsForm.tsx](src/components/GatewaySettingsForm.tsx)), unchanged. `/settings` redirects here.
  - `/remittance/settings`: the active environment and merchant, the Remittance environments (presets plus custom) and Remittance merchant profiles.
  - `/remittance/settings/merchants/[id]`: profile, signing keys (generate/import, fingerprint, download public PEM, activate), Simpaisa public key, client certificates (upload, expiry warning, activate). A merchant on another product's environment is a 404 here.
  - Disbursement, and real Collection, each get their own `/<product>/settings` the same way.
  - The webhook catcher is shared by every product, so it sits on `/logs`.
- **Remittance** (`/remittance`): overview with readiness checks for the active env and merchant (key present, cert present for production, flow) and links to the screens:
  - `/remittance/fx`, `/purposes`, `/initiate` (single), `/double` (register → initiate, carries the reference forward), `/inquiry` (by reference, plus a list of recent `remittances` rows with a re-inquire button), `/balance`, `/banks` (PK listByAccountType + verify account title; BD list → by code/routing no).
  - The initiate forms pick purposes and bank IDs from live lookups, with the reference auto-generated and editable.
- **Shared components**:
  - `RemittanceScreen` (form | preview | response layout).
  - `RequestPreview`: method, URL, headers, pretty body with the signature, signature variant and key fingerprint, and a copyable curl command without the client cert.
  - `ResponsePanel`: HTTP status, code + meaning, raw JSON, response-signature check.
  - `FinalStateBadge` (remitted / rejected / pending), reusing [src/components/StatusBadge.tsx](src/components/StatusBadge.tsx) styles.
  - Every screen has a "Preview request" and a "Send" button. Send on initiate asks for confirmation when the environment is production.

## Future (design only, not built)

- **`/api/remittance/postback`**:
  - Excluded from the middleware matcher.
  - Logs inbound and verifies `signature` against the merchant's Simpaisa public key.
  - Maps the state with `states.ts` and upserts `remittances` idempotently by (merchant, reference, state).
  - Answers 200.
  - Uses the existing `postbacks` table pattern.
- **Collection and Disbursement**: same environment and merchant tables (`product` column), same signer and transport, a new `src/lib/simpaisa/<product>/` folder each, and a nav tab that flips from coming soon to live.

## Phases / commits (each small and reviewable; stop for review at phase boundaries)

1. `docs: import Simpaisa remittance + platform docs`, then `docs: plan`.
2. **Settings and merchants**:
   - migration 0011 + types;
   - `config.ts` + environment and merchant routes;
   - Configuration UI sections.
3. **Keys and signer**:
   - vault + tests;
   - migration 0012 + keys.ts + routes + UI;
   - signer + tests.
4. **mTLS client**:
   - migration 0013 + certs.ts + upload UI;
   - transport.ts + log redaction/masking + migration 0014 (api_logs columns).
5. **Tabs**:
   - nav + landing page;
   - move Collection routes + redirects + link fixes.
6. **Remittance screens**:
   - shared components + states/codes;
   - lookup screens (purposes, balance, banks, FX);
   - inquiry + `remittances` table;
   - single initiate;
   - double flow.

## Verification

- `npm run typecheck`, `npm run lint`, `npm run build` after every commit.
- **Add vitest** (dev dependency) for pure server modules:
  - vault round-trip, plus tamper and wrong-AAD failures;
  - signer: the `java` signature verifies with `crypto.verify('sha256', …)` and equals `openssl dgst -sha256 -sign key.pem` on the same bytes; `prehashed` matches the Node doc sample; output is base64;
  - state and code mapping;
  - redaction/masking.
- **Manual**:
  - Apply the migrations on a Supabase branch and confirm that a non-admin session gets nothing from the new tables, and that **admins cannot select the `*_secrets` tables** via PostgREST.
  - Generate a key, download the public PEM, confirm with `openssl rsa -pubin -text`.
  - Upload a self-signed cert generated with the doc's openssl command.
  - On the Simpaisa **sandbox** with a real MID, in order: Purposes (GET) → Balance → Banks → FX (first signed POST: confirms the signature variant) → single initiate with a sandbox test account → Inquiry until a final state.
  - Check `/logs`: no private key, passphrase or full national ID or account number stored; signature redacted.
  - Old Collection URLs (`/orders`, `/wallets`, `/subscriptions`) redirect, and a JazzCash link still returns to `/pay/jc/return`.

## Open questions

### For you or Simpaisa

1. **Fixed egress IP**: does Remittance production whitelist IPs? If yes, choose a Vercel static-IP option on your plan or an external static-IP proxy. The proxy hook is designed for it.
2. **Signature canonicalisation**: is the signed string exactly the serialized `request` JSON bytes as sent (compact, in field order)? We sign what we send, so any canonical form is fine. Default is the Java single hash; confirm it on the first sandbox FX call.
3. **Response signatures**: the doc samples show `0x650c…` (looks like a placeholder). What is Simpaisa's public key for verification, and over which bytes?
4. **Merchant flow**: single or double API flow for your MID? It's stored per merchant.
5. **Operator ID**: Remittance doesn't use it. It's kept on the profile for Collection later. Confirm it's not needed in Remittance headers.
6. **Region on Vercel**: pin the Remittance functions to `bom1` (Mumbai) for latency to PK/BD?

### Doc discrepancies, to confirm with Simpaisa

These go into `docs/simpaisa/README.md`.

- **FX**:
  - The response sample wraps the body in `data`, uses `fxId` and `qDetails.qID`, while the table says `fxID` and `qDetails.iD`.
  - The FX page says to pass `qID` to Remit Initiate, but the Initiate request table has no `qID` field.
- `beneficiaryBankId` is listed as length 4, but the samples are 5 digits (`12485`).
- **Register-remit**: the table requires `amlStatus`; the sample sends `purpose` instead.
- **Double initiate**: the sample sends `remitReference`, which isn't in the table.
- **Purposes**: the sample codes (`1001` "Vendor Payments") conflict with the reference table (`1001` "Computer service").
- **EG remittance** is listed with `mode: payout`, and has no production URL.
- **BD list-by-code** query param is `routingNo` in the path and `routingNum` in the table.
- The Inquiry response has no status/message wrapper, and Balance uses hyphenated keys.
- "2048 bits with pkcs8 padding": PKCS#8 is a key *encoding*. The padding is assumed to be PKCS#1 v1.5.

## Status (2026-12-17)

Built: phases 1–6, with the tabs and Remittance screens brought forward on request.

Where the build differs from the plan above:

- **One migration, 0012**, holds signing keys, client certificates, the remittances ledger and the api_logs columns (planned as 0012–0014), so there is one SQL file to run.
- **One route, `POST /api/remittance/[op]`**, runs every operation, with `dryRun` for Preview. The operation list in `src/lib/simpaisa/remittance/operations.ts` drives both the forms and the server validation.
- **Client certificates are PEM only.** A .p12 / .pfx is split with openssl first (commands shown on the upload form). Node cannot read a PKCS#12 bundle's certificate details without an extra dependency.
- **The SHA-2 certificate-signature requirement is not checked** on upload; Node does not expose the signature algorithm.
- **Purpose codes** come from the documented reference table as suggestions; the live list is on the Purposes screen.

Still open: the questions above, the postback handler (design only), and the egress proxy (refuses if `SIMPAISA_EGRESS_PROXY_URL` is set).
