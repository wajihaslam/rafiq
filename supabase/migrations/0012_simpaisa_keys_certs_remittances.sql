-- ===========================================================================
-- Rafiq — Simpaisa signing keys, client certificates, remittances, log context
--
--   signing_keys / signing_key_secrets
--       RSA key pairs per merchant profile. The public half is readable by
--       admins (it is shared with Simpaisa anyway). The private half is
--       AES-256-GCM encrypted by the server with SIMPAISA_KEK, and lives in a
--       table with RLS on and NO policies: not even an admin session can read
--       it through the API. Only the server's secret-key client can.
--   client_certificates / client_certificate_secrets
--       The mutual-SSL client certificate per merchant profile; same split.
--   remittances
--       One row per reference the console has registered or initiated. Written
--       BEFORE the initiate call, so a timeout never loses track of money that
--       may have moved. Inquiry (and later the postback) updates it.
--   api_logs.product / api_logs.merchant_profile_id
--       So the log can be filtered per product and per merchant.
--
-- See docs/simpaisa/README.md for the signing and state rules.
-- ===========================================================================

-- --- merchant: Simpaisa's public key, for checking response signatures ------
alter table merchant_profiles
  add column simpaisa_public_key_pem text
    check (simpaisa_public_key_pem is null or simpaisa_public_key_pem like '-----BEGIN PUBLIC KEY-----%');

-- --- signing keys ------------------------------------------------------------
create table signing_keys (
  id                   uuid primary key,  -- chosen by the server: it is bound into the ciphertext
  merchant_profile_id  uuid not null references merchant_profiles(id) on delete cascade,
  label                text not null check (char_length(label) between 1 and 80),
  public_key_pem       text not null check (public_key_pem like '-----BEGIN PUBLIC KEY-----%'),
  fingerprint_sha256   text not null,
  bits                 int  not null check (bits >= 2048),
  source               text not null check (source in ('generated','imported')),
  is_active            boolean not null default false,
  created_at           timestamptz not null default now(),
  created_by           uuid references auth.users(id) on delete set null
);

create index signing_keys_merchant_idx on signing_keys (merchant_profile_id);
-- One active key per merchant: the one requests are signed with.
create unique index signing_keys_one_active on signing_keys (merchant_profile_id) where is_active;

create table signing_key_secrets (
  key_id      uuid primary key references signing_keys(id) on delete cascade,
  -- "v<kek version>:<iv>:<auth tag>:<ciphertext>", base64 parts. The AAD is
  -- "signing_keys:<key_id>", so a blob cannot be moved onto another row.
  sealed      text not null
);

-- --- client certificates -----------------------------------------------------
create table client_certificates (
  id                   uuid primary key,
  merchant_profile_id  uuid not null references merchant_profiles(id) on delete cascade,
  label                text not null check (char_length(label) between 1 and 80),
  format               text not null check (format in ('pem','pfx')),
  cert_pem             text not null,
  subject              text,
  issuer               text,
  serial               text,
  not_before           timestamptz,
  not_after            timestamptz,
  fingerprint_sha256   text not null,
  is_active            boolean not null default false,
  created_at           timestamptz not null default now(),
  created_by           uuid references auth.users(id) on delete set null
);

create index client_certificates_merchant_idx on client_certificates (merchant_profile_id);
create unique index client_certificates_one_active on client_certificates (merchant_profile_id) where is_active;

create table client_certificate_secrets (
  cert_id     uuid primary key references client_certificates(id) on delete cascade,
  -- PEM private key, or the whole PKCS#12 bundle, sealed like signing keys.
  sealed_key  text not null,
  -- Only for PKCS#12; sealed as well.
  sealed_passphrase text
);

-- --- remittances -------------------------------------------------------------
create table remittances (
  id                    uuid primary key default gen_random_uuid(),
  merchant_profile_id   uuid not null references merchant_profiles(id) on delete restrict,
  environment_id        uuid not null references simpaisa_environments(id) on delete restrict,
  reference             text not null check (char_length(reference) between 1 and 45),
  flow                  text not null check (flow in ('single','double')),
  -- registered: double flow step 1 done. submitted: remit-initiate was sent.
  stage                 text not null check (stage in ('registered','submitted')),
  amount                text,
  currency              text,
  purpose               text,
  beneficiary_bank_id   text,
  -- Last 4 digits only. The full number stays in Simpaisa's records.
  beneficiary_account_masked text,
  remitter_name         text,
  beneficiary_name      text,
  last_code             text,
  last_message          text,
  -- Simpaisa's own state (in_process, remitted, …) and our three-way reading.
  raw_state             text,
  final_state           text not null default 'pending' check (final_state in ('pending','remitted','rejected')),
  simpaisa_uuid         text,
  last_inquired_at      timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  created_by            uuid references auth.users(id) on delete set null,
  unique (merchant_profile_id, reference)
);

create index remittances_recent_idx on remittances (created_at desc);

create trigger remittances_touch before update on remittances
  for each row execute function touch_updated_at();

-- --- api log context ---------------------------------------------------------
alter table api_logs
  add column product text,
  add column merchant_profile_id uuid references merchant_profiles(id) on delete set null;

create index api_logs_product_idx on api_logs (product, created_at desc);

-- --- RLS ---------------------------------------------------------------------
alter table signing_keys                enable row level security;
alter table signing_key_secrets         enable row level security;
alter table client_certificates         enable row level security;
alter table client_certificate_secrets  enable row level security;
alter table remittances                 enable row level security;

create policy signing_keys_read_admin on signing_keys
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

create policy client_certificates_read_admin on client_certificates
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

create policy remittances_read_admin on remittances
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

-- The secrets tables get no policy at all, and no grants either, so a browser
-- session cannot reach them whatever its role.
revoke all on signing_key_secrets        from anon, authenticated;
revoke all on client_certificate_secrets from anon, authenticated;
