# Simpaisa API reference (vendored)

These pages are copied from Simpaisa's GitBook documentation
(`simpaisa.gitbook.io/simpaisa-docs`), via the local export in
`simpaisa-api-docs/data/gitbook-cache/pages`. Only the GitBook header line
and the "Agent Instructions" footer were removed; the content is otherwise
untouched. Code in `src/lib/simpaisa/` cites these files by path.

They are the **contract we build against**, not a spec we control. Where the
pages contradict each other, the conflict is listed under
[Doc discrepancies](#doc-discrepancies) along with what the code does about it,
until Simpaisa confirms the answer.

## Index

### Getting started

| Page | What it covers |
|---|---|
| [getting-started/environments.md](getting-started/environments.md) | Sandbox and production base URLs per product and region; `mode` / `region` / `version` headers |
| [getting-started/integration-checklist.md](getting-started/integration-checklist.md) | Go-live checklist (mutual SSL, IP whitelisting, postbacks) |

### Platform

| Page | What it covers |
|---|---|
| [platform/signature-samples.md](platform/signature-samples.md) | RSA-SHA256 request signing; samples in Java, PHP, Node, C#, Python |
| [platform/rsa-mutual-ssl.md](platform/rsa-mutual-ssl.md) | Mutual (2-way) TLS requirements and certificate generation |
| [platform/remittance.md](platform/remittance.md) | Remittance business status codes (`0000`, `0005`, …) |
| [platform/webhooks.md](platform/webhooks.md) | Postbacks: delivery, `200` acknowledgement, signature |
| [platform/idempotency.md](platform/idempotency.md) | `Request-Id` / `RequestID` headers. Pay-in only; **not documented for remittance** |
| [platform/error-handling.md](platform/error-handling.md) | HTTP status vs. business status codes |

### Remittance

| Page | Method and path |
|---|---|
| [remittance/overview.md](remittance/overview.md) | Base URLs, headers, PK and BD flows |
| [remittance/remittance-states.md](remittance/remittance-states.md) | `in_process` … `remitted` / `rejected` / `reversed` |
| [remittance/get-fx-rate.md](remittance/get-fx-rate.md) | `POST /remittance/{merchantId}/getFxRate` (signed) |
| [remittance/list-payment-purposes.md](remittance/list-payment-purposes.md) | `GET /remittance/{merchantId}/reasons/list` |
| [remittance/payment-reasons-reference.md](remittance/payment-reasons-reference.md) | Static purpose-code table |
| [remittance/remit-initiate-single.md](remittance/remit-initiate-single.md) | `POST /remittance/{merchantId}/remit-initiate` (signed, single flow) |
| [remittance/register-remit.md](remittance/register-remit.md) | `POST /remittance/{merchantId}/register-remit-info` (signed, double flow step 1) |
| [remittance/remit-initiate-double.md](remittance/remit-initiate-double.md) | `POST /remittance/{merchantId}/remit-initiate` (signed, double flow step 2) |
| [remittance/transaction-inquiry.md](remittance/transaction-inquiry.md) | `GET /remittance/{merchantId}/inquire?reference=` |
| [remittance/merchant-balance-inquiry.md](remittance/merchant-balance-inquiry.md) | `GET /remittance/{merchantId}/balance-data` |
| [remittance/pakistan/list-banks.md](remittance/pakistan/list-banks.md) | `GET /remittance/{merchantId}/banks/listByAccountType` (PK) |
| [remittance/pakistan/verify-account-title.md](remittance/pakistan/verify-account-title.md) | `POST /remittance/{merchantId}/fetch-account` (PK, signed) |
| [remittance/bangladesh/list-banks.md](remittance/bangladesh/list-banks.md) | `GET /remittance/{merchantId}/banks/list` (BD) |
| [remittance/bangladesh/list-banks-by-code.md](remittance/bangladesh/list-banks-by-code.md) | `GET /remittance/{merchantId}/banks/list/{bankCode}?routingNo=` (BD) |

## How Rafiq reads these docs

These are decisions the docs leave open. Each is made explicitly, so it can be
changed in one place when Simpaisa answers.

- **What gets signed.** The JSON `request` object, serialised once. Those exact
  bytes are both signed and sent: the body is assembled as
  `{"request":<bytes>,"signature":"<base64>"}`, so the signed text and the
  sent text cannot drift apart through re-serialisation.
- **Which hashing.** The samples disagree (see below). By default the code
  follows **Java / C#**: one SHA-256 inside RSASSA-PKCS1-v1_5
  (`SHA256withRSA` over the UTF-8 bytes). A per-merchant `signature_variant`
  of `prehashed` reproduces the PHP / Node / Python samples instead, so a
  sandbox "invalid signature" can be fixed without a deploy.
- **Signature encoding.** Base64, as in the Java, PHP, Node and C# samples.
- **GET calls are unsigned.** None of the GET endpoints document a signature
  or a body.
- **Final state.** Only `remitted` (success) and `rejected` (failure) are
  final. `reversed` is treated as rejected and flagged. Every other state, and
  any unknown one, is pending. A successful initiate response (`0000`) only
  means *accepted*; the outcome comes from Inquiry or the postback.
- **No automatic retries.** `error-handling.md` suggests retrying `5xx`, but
  idempotency is documented for pay-in only. A retried `remit-initiate` could
  send money twice, so a timeout or `5xx` leaves the remittance pending and is
  resolved by Inquiry.
- **Mutual SSL.** Required for production environments, optional in sandbox
  ("only required for production", `remittance/overview.md`).

## Doc discrepancies

To be confirmed with Simpaisa. Until then the code follows the behaviour noted
under "Rafiq does".

| # | Where | The conflict | Rafiq does |
|---|---|---|---|
| 1 | `platform/signature-samples.md` | Java and C# hash once (`SHA256withRSA` over the data; `SignHash` over one SHA-256). PHP, Node and Python hash the data and then sign that hash with SHA-256 again, which produces a different signature. Python also prints **hex**, not base64. | Java by default; `prehashed` per merchant; base64 |
| 2 | `platform/signature-samples.md` | "2048 bits long with pkcs8 padding". PKCS#8 is a private-key *encoding*, not a padding scheme. | Keys stored as PKCS#8; padding PKCS#1 v1.5 (what every sample uses) |
| 3 | `platform/signature-samples.md` | Java `data.getBytes()` uses the platform default charset. | UTF-8 |
| 4 | `remittance/get-fx-rate.md` | The response table names `fxID` and `qDetails.iD`; the sample has a `data` wrapper, `fxId` and `qDetails.qID`. | Read both spellings; show the raw response |
| 5 | `remittance/get-fx-rate.md` vs. `remit-initiate-single.md` | FX says to pass `qDetails.iD` as `qID` to Remit Initiate, but the Initiate request table has no `qID`. | Optional `qID` field on initiate, sent only when filled in |
| 6 | `remit-initiate-single.md`, `register-remit.md` | `beneficiaryBankId` is length 4, but the samples (and PK List Banks) use 5 digits (`12485`, `12557`). | Accept up to 5 digits |
| 7 | `register-remit.md` | The table requires `amlStatus`; the sample sends `purpose` and no `amlStatus`. | Send `amlStatus`; `purpose` optional |
| 8 | `remit-initiate-double.md` | The sample sends `remitReference`; the request table does not list it. The response sample also lacks the `remitReference` the response table promises. | Optional `remitReference` field; read it from the response when present |
| 9 | `list-payment-purposes.md` vs. `payment-reasons-reference.md` | The sample has `1001` = "Vendor Payments"; the reference table has `1001` = "Computer service". | Use the live list; the static table is a fallback only |
| 10 | `getting-started/environments.md` | The Egypt **Remittance** tab lists `mode: payout`; every other remittance page says `mode: remittance`. Egypt has no production URL. | `remittance`; the header is editable per merchant. EG is sandbox only |
| 11 | `bangladesh/list-banks-by-code.md` | The query parameter is `routingNo` in the path and `routingNum` in the table. | `routingNo` (the URL is what the server parses) |
| 12 | `transaction-inquiry.md` | The response has no `status` / `message` and no `response` wrapper: the top level is `remittance`. | Read `remittance.state`; a missing object counts as not found / pending |
| 13 | `merchant-balance-inquiry.md` | Keys are hyphenated (`available-balance`), unlike every other response. | Read as documented |
| 14 | Initiate responses | The response `signature` samples (`0x650c…`) look like placeholders, and the docs do not say which bytes the response signature covers. | Best-effort verification against the merchant's configured Simpaisa public key; shown, never enforced |
| 15 | `getting-started/integration-checklist.md` | "Confirm IP whitelisting if required" for production pay-out and remittance. Vercel functions have no fixed egress IP. | Open: an egress-proxy hook is designed but not enabled |
