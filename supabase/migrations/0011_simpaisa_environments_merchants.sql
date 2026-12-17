-- ===========================================================================
-- Rafiq — Simpaisa environments, merchant profiles and the active context
--
-- The real Simpaisa APIs are reached through these three tables. They do not
-- replace `gateway_settings`, which keeps driving the mock Collection gateway
-- until real Collection is built.
--
--   simpaisa_environments    one base URL per (product, region, kind), seeded
--                            from docs/simpaisa/getting-started/environments.md
--   merchant_profiles        a MID provisioned on one environment, with the
--                            headers and signing behaviour it needs
--   simpaisa_active_context  which environment and merchant each product's
--                            screens use right now (one row per product)
--
-- Reads: admins only, via RLS. Writes: the server, using the secret key, after
-- validating against the same rules the gateway applies.
-- ===========================================================================

-- --- environments ----------------------------------------------------------
create table simpaisa_environments (
  id             uuid primary key default gen_random_uuid(),
  product        text not null check (product in ('remittance','collection','disbursement')),
  region         text not null check (region in ('PK','BD','EG')),
  kind           text not null check (kind in ('sandbox','production')),
  label          text not null check (char_length(label) between 1 and 80),
  -- Used verbatim: endpoint paths start at `/remittance/...` and are appended.
  -- Production must be https; a custom sandbox (a mock, a tunnel) may be http.
  base_url       text not null check (
    base_url ~ '^https://' or (kind = 'sandbox' and base_url ~ '^http://')
  ),
  -- Mutual SSL is "only required for production" (remittance/overview.md).
  requires_mtls  boolean not null default false,
  -- Presets come from the docs and are read-only in the app; `preset_key`
  -- keeps this seed idempotent and lets a later migration find them.
  is_preset      boolean not null default false,
  preset_key     text unique,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references auth.users(id) on delete set null,
  check (is_preset = (preset_key is not null))
);

create index simpaisa_environments_product_idx on simpaisa_environments (product, region, kind);

create trigger simpaisa_environments_touch before update on simpaisa_environments
  for each row execute function touch_updated_at();

-- Remittance presets. Egypt has no production URL in the docs.
insert into simpaisa_environments
  (product, region, kind, label, base_url, requires_mtls, is_preset, preset_key)
values
  ('remittance','PK','sandbox',    'Remittance · Pakistan · Sandbox',    'https://sandbox.simpaisa.com',   false, true, 'remittance.PK.sandbox'),
  ('remittance','PK','production', 'Remittance · Pakistan · Production', 'https://remit.commerceplex.com', true,  true, 'remittance.PK.production'),
  ('remittance','BD','sandbox',    'Remittance · Bangladesh · Sandbox',  'https://sandbox.simpaisa.com',   false, true, 'remittance.BD.sandbox'),
  ('remittance','BD','production', 'Remittance · Bangladesh · Production','https://bd.commerceplex.com',   true,  true, 'remittance.BD.production'),
  ('remittance','EG','sandbox',    'Remittance · Egypt · Sandbox',       'https://sandbox.simpaisa.com',   false, true, 'remittance.EG.sandbox')
on conflict (preset_key) do nothing;

-- --- merchant profiles -----------------------------------------------------
create table merchant_profiles (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (char_length(name) between 1 and 80),
  -- A MID is provisioned on one environment; sandbox and production MIDs differ.
  -- Region comes from the environment, so the two cannot disagree.
  environment_id     uuid not null references simpaisa_environments(id) on delete restrict,
  -- "String, length 10" in every remittance request table.
  merchant_id        text not null check (merchant_id ~ '^\d{1,10}$'),
  -- Unused by Remittance; kept for Collection, where it is a header and a field.
  operator_id        text check (operator_id is null or operator_id ~ '^\d{1,10}$'),
  -- `mode` and `version` headers. Editable because the docs disagree on EG.
  header_mode        text not null default 'remittance' check (header_mode ~ '^[a-z][a-z_-]{0,31}$'),
  header_version     text not null default '3.0' check (header_version ~ '^\d+(\.\d+){0,3}$'),
  -- docs/simpaisa/README.md, discrepancy 1: Java/C# hash once; the PHP, Node
  -- and Python samples hash twice. Java is the default.
  signature_variant  text not null default 'java' check (signature_variant in ('java','prehashed')),
  -- "Consult your integration POC to confirm whether you are on the single or
  -- double API flow" (remittance/overview.md).
  remittance_flow    text not null default 'single' check (remittance_flow in ('single','double')),
  notes              text check (notes is null or char_length(notes) <= 500),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  updated_by         uuid references auth.users(id) on delete set null,
  unique (environment_id, name)
);

create index merchant_profiles_environment_idx on merchant_profiles (environment_id);

create trigger merchant_profiles_touch before update on merchant_profiles
  for each row execute function touch_updated_at();

-- --- active context --------------------------------------------------------
create table simpaisa_active_context (
  product              text primary key check (product in ('remittance','collection','disbursement')),
  environment_id       uuid references simpaisa_environments(id) on delete set null,
  merchant_profile_id  uuid references merchant_profiles(id) on delete set null,
  updated_at           timestamptz not null default now(),
  updated_by           uuid references auth.users(id) on delete set null
);

create trigger simpaisa_active_context_touch before update on simpaisa_active_context
  for each row execute function touch_updated_at();

-- The environment must belong to the product, and the merchant must be on that
-- environment. Otherwise a production MID could be sent to the sandbox host,
-- or the other way round.
create function simpaisa_active_context_check() returns trigger
language plpgsql as $$
begin
  if new.environment_id is not null and not exists (
    select 1 from simpaisa_environments e
    where e.id = new.environment_id and e.product = new.product
  ) then
    raise exception 'environment % is not a % environment', new.environment_id, new.product;
  end if;

  if new.merchant_profile_id is not null and (
    new.environment_id is null or not exists (
      select 1 from merchant_profiles m
      where m.id = new.merchant_profile_id and m.environment_id = new.environment_id
    )
  ) then
    raise exception 'merchant % is not provisioned on the active environment', new.merchant_profile_id;
  end if;

  return new;
end;
$$;

create trigger simpaisa_active_context_valid before insert or update on simpaisa_active_context
  for each row execute function simpaisa_active_context_check();

-- Moving a merchant to another environment while it is active would break the
-- rule above without touching the context row, so clear it instead.
create function merchant_profiles_env_change() returns trigger
language plpgsql as $$
begin
  if new.environment_id is distinct from old.environment_id then
    update simpaisa_active_context
       set merchant_profile_id = null
     where merchant_profile_id = new.id;
  end if;
  return new;
end;
$$;

create trigger merchant_profiles_env_change after update of environment_id on merchant_profiles
  for each row execute function merchant_profiles_env_change();

insert into simpaisa_active_context (product, environment_id)
select 'remittance', id from simpaisa_environments where preset_key = 'remittance.PK.sandbox'
on conflict (product) do nothing;

-- --- RLS -------------------------------------------------------------------
alter table simpaisa_environments   enable row level security;
alter table merchant_profiles       enable row level security;
alter table simpaisa_active_context enable row level security;

create policy simpaisa_environments_read_admin on simpaisa_environments
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

create policy merchant_profiles_read_admin on merchant_profiles
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

create policy simpaisa_active_context_read_admin on simpaisa_active_context
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );
