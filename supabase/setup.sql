-- ===========================================================================
-- Rafiq — one-paste setup for a fresh Supabase project.
--
-- Paste this whole file into the Supabase SQL editor and run it. It is the
-- concatenation of every file in migrations/ (in order) followed by seed.sql,
-- generated for convenience — those files remain the source of truth, so edit
-- them and regenerate rather than editing this one.
-- ===========================================================================
-- >>> migrations/0001_init.sql

-- ===========================================================================
-- Rafiq — Stage 1 (Collection): shopping cart + subscriptions/tokenization
-- ===========================================================================

create extension if not exists "pgcrypto";

-- --- enums -----------------------------------------------------------------
create type product_kind   as enum ('one_time', 'subscription');
create type order_status    as enum ('pending','paid','failed','cancelled','refund_submitted','refunded');
create type token_status    as enum ('active','delinked','expired');
create type sub_status      as enum ('active','paused','cancelled','past_due');
create type txn_kind        as enum ('payment','tokenization','direct_payment','refund','delink');

-- --- profiles --------------------------------------------------------------
create table profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  -- national significant digits are what the gateway compares on; store as
  -- entered and normalise at call time.
  msisdn      text check (msisdn is null or msisdn ~ '^0?3\d{9}$'),
  created_at  timestamptz not null default now()
);

create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function handle_new_user();

-- --- catalogue -------------------------------------------------------------
create table products (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique,
  name          text not null,
  description   text,
  image_url     text,
  -- PKR, 2 decimals max: the gateway rejects more (0002 Invalid-Product/Amount)
  price         numeric(12,2) not null check (price > 0),
  kind          product_kind not null default 'one_time',
  -- billing period for kind = 'subscription'
  interval_days int check (interval_days is null or interval_days > 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  constraint subscription_needs_interval
    check (kind <> 'subscription' or interval_days is not null)
);

-- --- cart ------------------------------------------------------------------
create table carts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  status     text not null default 'open' check (status in ('open','ordered','abandoned')),
  created_at timestamptz not null default now()
);
-- at most one open cart per user
create unique index carts_one_open_per_user on carts (user_id) where status = 'open';

create table cart_items (
  id         uuid primary key default gen_random_uuid(),
  cart_id    uuid not null references carts(id) on delete cascade,
  product_id uuid not null references products(id),
  qty        int  not null default 1 check (qty > 0),
  unit_price numeric(12,2) not null check (unit_price > 0),
  unique (cart_id, product_id)
);

-- --- saved wallets (tokenization) -----------------------------------------
create table payment_tokens (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  operator_id text not null check (operator_id in ('100007','100008')),
  -- the gateway's sourceId. A token belongs to exactly one merchant, so this
  -- is unique per row and never shared across users.
  source_id   text not null unique,
  msisdn      text not null,
  label       text,
  status      token_status not null default 'active',
  linked_at   timestamptz not null default now(),
  -- a token lives one year
  expires_at  timestamptz not null default (now() + interval '1 year')
);
create index payment_tokens_user_active on payment_tokens (user_id) where status = 'active';

-- In-flight wallet links, keyed by the orderId/userKey we sent.
--   Easypaisa: holds initiate's transactionId until verify redeems it.
--   JazzCash:  holds the hosted-page consent until finalize redeems it —
--              finalize is idempotent per orderId, so retrying is safe.
create table wallet_registrations (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users(id) on delete cascade,
  order_ref              text not null unique,
  operator_id            text not null,
  msisdn                 text not null,
  label                  text,
  gateway_transaction_id text,
  status                 text not null default 'pending'
                           check (status in ('pending','linked','declined','failed')),
  status_code            text,
  message                text,
  created_at             timestamptz not null default now()
);

-- --- orders ----------------------------------------------------------------
create table orders (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  -- our own reference; sent as userKey (wallet) or orderId (hosted page).
  order_ref     text not null unique,
  amount        numeric(12,2) not null check (amount > 0),
  status        order_status not null default 'pending',
  operator_id   text,
  msisdn        text,
  -- 'wallet_otp' | 'wallet_non_otp' | 'hosted_page' | 'direct_payment'
  channel       text not null,
  -- latest gateway code seen for this order
  status_code   text,
  message       text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index orders_user_created on orders (user_id, created_at desc);

create table order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references orders(id) on delete cascade,
  product_id uuid not null references products(id),
  name       text not null,          -- snapshot, so history survives edits
  qty        int  not null check (qty > 0),
  unit_price numeric(12,2) not null
);

-- Every gateway exchange, in order. The audit trail for reconciliation.
create table transactions (
  id                     uuid primary key default gen_random_uuid(),
  order_id               uuid references orders(id) on delete set null,
  user_id                uuid references auth.users(id) on delete set null,
  gateway_transaction_id text,
  operator_id            text,
  kind                   txn_kind not null,
  status_code            text not null,
  message                text,
  -- true for 0007/0018/0037/0094/9999 and anything unrecognised: outcome
  -- unknown, money may have moved. Never surface these as a failure.
  indeterminate          boolean not null default false,
  request                jsonb,
  response               jsonb,
  created_at             timestamptz not null default now()
);
create index transactions_order on transactions (order_id, created_at);
create index transactions_gateway_txn on transactions (gateway_transaction_id);

-- --- subscriptions ---------------------------------------------------------
create table subscriptions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  product_id        uuid not null references products(id),
  payment_token_id  uuid not null references payment_tokens(id),
  status            sub_status not null default 'active',
  interval_days     int not null check (interval_days > 0),
  amount            numeric(12,2) not null check (amount > 0),
  next_charge_at    timestamptz not null default now(),
  last_charge_at    timestamptz,
  failed_attempts   int not null default 0,
  created_at        timestamptz not null default now(),
  unique (user_id, product_id)
);
create index subscriptions_due on subscriptions (next_charge_at) where status = 'active';

create table subscription_charges (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  order_id        uuid not null references orders(id) on delete cascade,
  period_start    timestamptz not null,
  created_at      timestamptz not null default now()
);

-- --- gateway postbacks -----------------------------------------------------
create table postbacks (
  id          uuid primary key default gen_random_uuid(),
  payload     jsonb not null,
  processed   boolean not null default false,
  error       text,
  received_at timestamptz not null default now()
);

-- --- updated_at ------------------------------------------------------------
create function touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;

create trigger orders_touch before update on orders
  for each row execute function touch_updated_at();

-- ===========================================================================
-- Row Level Security
-- ===========================================================================
alter table profiles             enable row level security;
alter table products             enable row level security;
alter table carts                enable row level security;
alter table cart_items           enable row level security;
alter table payment_tokens       enable row level security;
alter table wallet_registrations enable row level security;
alter table orders               enable row level security;
alter table order_items          enable row level security;
alter table transactions         enable row level security;
alter table subscriptions        enable row level security;
alter table subscription_charges enable row level security;
alter table postbacks            enable row level security;

-- Catalogue is public read; writes are service-role only (no policy).
create policy products_read_active on products
  for select using (active);

create policy profiles_self on profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy carts_self on carts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy cart_items_self on cart_items
  for all using (
    exists (select 1 from carts c where c.id = cart_id and c.user_id = auth.uid())
  ) with check (
    exists (select 1 from carts c where c.id = cart_id and c.user_id = auth.uid())
  );

-- Tokens: readable and delinkable by their owner, but only the server (service
-- role) may mint one — a sourceId must come from a real gateway response.
create policy payment_tokens_read on payment_tokens
  for select using (auth.uid() = user_id);
create policy payment_tokens_update on payment_tokens
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy wallet_registrations_read on wallet_registrations
  for select using (auth.uid() = user_id);

-- Orders and their children are read-only to the owner; they are created and
-- advanced server-side so a client can never mark its own order paid.
create policy orders_read on orders
  for select using (auth.uid() = user_id);

create policy order_items_read on order_items
  for select using (
    exists (select 1 from orders o where o.id = order_id and o.user_id = auth.uid())
  );

create policy transactions_read on transactions
  for select using (auth.uid() = user_id);

create policy subscriptions_read on subscriptions
  for select using (auth.uid() = user_id);
-- the owner may pause/cancel; amount and schedule are server-managed
create policy subscriptions_update on subscriptions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy subscription_charges_read on subscription_charges
  for select using (
    exists (select 1 from subscriptions s
            where s.id = subscription_id and s.user_id = auth.uid())
  );

-- postbacks: service role only. No policy = no client access.

-- >>> migrations/0002_gateway_settings.sql

-- ===========================================================================
-- Rafiq — runtime gateway configuration
--
-- Merchant id, flow and Payment API base URL move out of the environment and
-- into a single editable row, so switching MID or pointing at a different
-- gateway host no longer needs a redeploy. Env stays the fallback: an empty
-- table behaves exactly like before this migration.
-- ===========================================================================

-- Who may edit that row. Deliberately a column and not a Supabase role: this
-- is app-level authorisation, and RLS below reads it.
alter table profiles add column is_admin boolean not null default false;

create table gateway_settings (
  -- One row, forever. The check is what makes that true.
  id          boolean primary key default true check (id),

  -- null on any column means "keep using the environment value".
  merchant_id text check (merchant_id is null or merchant_id ~ '^\d{7}$'),
  -- 'otp' | 'non_otp'. Must match how the MID was provisioned — the other
  -- flow's sequence answers 0015 Invalid-Flow.
  flow        text check (flow is null or flow in ('otp','non_otp')),
  -- Base URL WITHOUT the gateway prefix, e.g. https://gateway.example.com
  base_url    text check (base_url is null or base_url ~ '^https?://'),

  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null
);

create trigger gateway_settings_touch before update on gateway_settings
  for each row execute function touch_updated_at();

alter table gateway_settings enable row level security;

-- Readable by admins so the settings page can render without the secret key;
-- writes go through the server (service role), which also validates the values
-- against the same rules the gateway enforces.
create policy gateway_settings_read_admin on gateway_settings
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

-- Seed the singleton with all-null so the settings page always has a row to
-- show; every column falls back to the environment until someone fills it in.
insert into gateway_settings (id) values (true) on conflict (id) do nothing;

-- >>> migrations/0003_api_logs.sql

-- ===========================================================================
-- Rafiq — API call log
--
-- Every HTTP conversation this app takes part in, in one table:
--   'outbound' — a call we made to the Collection gateway
--   'inbound'  — a call something made to us (the webhook catcher, postbacks)
--
-- This is a diagnostic trail, not an audit trail: `transactions` remains the
-- record of what happened to money. Logging is therefore best-effort and must
-- never fail a payment — see `@/lib/api-logs`.
-- ===========================================================================

create type api_log_direction as enum ('outbound', 'inbound');

create table api_logs (
  id               uuid primary key default gen_random_uuid(),

  direction        api_log_direction not null,
  -- Short operation name, e.g. 'collection.initiate' or 'webhook.catch'.
  -- Grouping by this is the fastest way to answer "is delink broken?".
  label            text not null,

  method           text not null,
  url              text not null,

  -- Headers and bodies are stored redacted; see REDACTED_KEYS in the library.
  -- A body that is not JSON is wrapped as {"raw": "..."} so the column stays
  -- jsonb and the viewer has exactly one shape to render.
  request_headers  jsonb,
  request_body     jsonb,
  response_headers jsonb,
  response_body    jsonb,

  -- HTTP status. Null when the request never completed (see `error`).
  status_code      int,
  -- The gateway's own code from the body (`status`), which is where the real
  -- outcome lives — wallet endpoints answer HTTP 200 even when they decline.
  gateway_code     text,
  -- classify(gateway_code): 'success' | 'failure' | 'pending' | 'indeterminate'
  outcome          text,

  -- The Request-Id header we sent, so a log line can be quoted to the gateway.
  request_id       text,
  duration_ms      int,
  -- Transport failure or handler exception. Present iff the call did not
  -- produce a usable response.
  error            text,

  -- Who triggered it, when there was a session. Null for cron and webhooks.
  user_id          uuid references auth.users(id) on delete set null,

  created_at       timestamptz not null default now()
);

-- The viewer is "newest first, optionally filtered"; these cover both.
create index api_logs_created_at_idx on api_logs (created_at desc);
create index api_logs_direction_idx  on api_logs (direction, created_at desc);
create index api_logs_label_idx      on api_logs (label, created_at desc);

alter table api_logs enable row level security;

-- Admins only: request bodies carry msisdns and source tokens. Writes go
-- through the service role, so there is deliberately no insert policy.
create policy api_logs_read_admin on api_logs
  for select using (
    exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin)
  );

-- ---------------------------------------------------------------------------
-- Default the Payment API base URL, so a fresh install points somewhere real
-- instead of refusing every call. Overridable from /settings at any time.
-- ---------------------------------------------------------------------------
update gateway_settings
   set base_url = 'http://3.127.43.66:8001'
 where id and base_url is null;

-- >>> migrations/0004_base_url_includes_prefix.sql

-- ===========================================================================
-- Rafiq — the base URL now carries the gateway prefix
--
-- `gateway_settings.base_url` used to be the origin alone, with the client
-- appending COLLECTION_GATEWAY_PREFIX ('/mock/collection') to it. The client
-- now appends the endpoint path verbatim instead, starting at the version
-- segment, so the prefix has to live in the stored value.
--
-- Storing the whole thing is what makes the setting honest: what you see on
-- /settings is what a request is addressed to, with nothing spliced in behind
-- your back. The previous split produced
-- '/mock/collection/mock/collection/v2/…' the moment someone pasted the URL
-- they had actually been given.
--
-- Both statements are idempotent, so this is safe to re-run.
-- ===========================================================================

-- 1. Repair a value that already had the prefix doubled by the old client.
update gateway_settings
   set base_url = replace(base_url, '/mock/collection/mock/collection',
                                    '/mock/collection')
 where id and base_url like '%/mock/collection/mock/collection%';

-- 2. Add the prefix to a bare origin — including the one migration 0003
--    seeded. A base URL that already carries a path is left alone: it points
--    at a gateway with a different prefix, which is now expressible.
update gateway_settings
   set base_url = rtrim(base_url, '/') || '/mock/collection'
 where id
   and base_url is not null
   -- no path beyond the origin: 'scheme://host[:port]' and nothing more
   and base_url ~ '^https?://[^/]+/?$';

-- >>> migrations/0005_two_merchants.sql

-- ===========================================================================
-- Rafiq — one merchant per flow, with a switch
--
-- A MID is provisioned on exactly one flow: calling the other one's sequence
-- answers 0015 Invalid-Flow. Testing both therefore meant retyping the merchant
-- id every time the flow changed, and a half-done switch — new flow, old MID —
-- is a configuration that looks fine and fails every call.
--
-- So both merchants are stored side by side and `flow` becomes the switch that
-- says which of them is live. The pair moves together or not at all, and the
-- invalid combination is no longer expressible.
-- ===========================================================================

alter table gateway_settings
  add column merchant_id_otp text
    check (merchant_id_otp is null or merchant_id_otp ~ '^\d{7}$'),
  add column merchant_id_non_otp text
    check (merchant_id_non_otp is null or merchant_id_non_otp ~ '^\d{7}$');

-- Move the existing merchant into the slot its recorded flow names.
update gateway_settings
   set merchant_id_otp = merchant_id
 where id and flow = 'otp' and merchant_id is not null;

update gateway_settings
   set merchant_id_non_otp = merchant_id
 where id and flow = 'non_otp' and merchant_id is not null;

-- A merchant id stored with no flow is deliberately NOT migrated: which
-- sequence it was provisioned on is exactly the thing that is unknown, and
-- guessing would send half of all merchants down the wrong one. That state
-- already blocked payments (`getGatewayConfig` refuses on a missing flow), so
-- nothing that worked stops working — an admin re-enters it under the right
-- heading.

-- `flow` now means "which merchant is live", so a single `merchant_id` would be
-- a second, contradictable answer to the same question.
alter table gateway_settings drop column merchant_id;

-- >>> migrations/0006_tokenization_merchant.sql

-- ===========================================================================
-- Rafiq — a third merchant, for tokenization
--
-- Three MIDs, each provisioned for one job:
--
--   payment      OTP or Non-OTP, whichever `flow` selects
--   tokenization every call that mints, charges or retires a stored token
--
-- Tokenization is not a flow you switch to — it runs alongside whichever
-- payment flow is live, so it is a third slot rather than a third option on the
-- selector. A sourceId belongs to the merchant that minted it, which is why
-- direct-payment and delink follow the token's merchant and not the payment
-- one: charging a token under a different MID answers 0003.
-- ===========================================================================

alter table gateway_settings
  add column merchant_id_tokenization text
    check (merchant_id_tokenization is null or merchant_id_tokenization ~ '^\d{7}$');

-- Seed the MIDs this deployment was given, without disturbing anything an
-- admin has already set — `is null` on each column keeps it re-runnable and
-- keeps /settings the authority.
update gateway_settings
   set merchant_id_non_otp = coalesce(merchant_id_non_otp, '7000111'),
       merchant_id_otp = coalesce(merchant_id_otp, '7000222'),
       merchant_id_tokenization = coalesce(merchant_id_tokenization, '7000333')
 where id;

-- >>> migrations/0007_test_amounts.sql

-- ===========================================================================
-- Rafiq — catalogue priced for live gateway testing
--
-- The seeded catalogue used realistic retail prices (Rs 149 – Rs 12,999), which
-- is the wrong shape for testing against a real wallet: every run either
-- exceeds a test wallet's balance or its per-transaction threshold, and 0009 /
-- 0016 / 0027 crowd out the codes you actually wanted to exercise.
--
-- Everything is therefore re-priced into the Rs 5 – Rs 200 band, keeping the
-- catalogue's relative order so the cart still reads sensibly: the cable is
-- still the cheapest thing and the watch still the dearest.
--
-- Matched on slug, so this is safe to re-run and does not depend on ids.
-- ===========================================================================

update products set price = 5   where slug = 'usb-c-cable-2m';
update products set price = 10  where slug = 'rafiq-plus-weekly';
update products set price = 30  where slug = 'rafiq-plus-monthly';
update products set price = 50  where slug = 'laptop-sleeve';
update products set price = 100 where slug = 'power-bank-20k';
update products set price = 150 where slug = 'wireless-earbuds';
update products set price = 200 where slug = 'smart-watch';

-- Existing subscriptions carry their own copy of the amount, taken at signup.
-- Left alone on purpose: what a customer agreed to pay is not something a
-- catalogue re-pricing gets to change behind their back. Cancel and re-subscribe
-- to move an existing subscription onto the new amount.

-- >>> migrations/0008_per_wallet_subscriptions.sql

-- ===========================================================================
-- Rafiq — one subscription per wallet, and one charge per period
--
-- Two corrections to 0001, both exposed by subscribing from the per-operator
-- panels on /subscriptions:
--
--  1. `unique (user_id, product_id)` allowed a customer only one subscription
--     to a plan across *all* their wallets, so subscribing the same plan on
--     Easypaisa and on JazzCash was impossible — the second attempt came back
--     0005. The wallet is part of what makes a subscription distinct, so it
--     belongs in the key.
--
--  2. `subscription_charges` had no key on the period, so a manual "Pay now"
--     racing the scheduler could bill the same period twice. Making the period
--     unique per subscription turns that into a database error we can catch
--     *before* any money moves, rather than a duplicate charge we discover
--     afterwards.
-- ===========================================================================

alter table subscriptions
  drop constraint if exists subscriptions_user_id_product_id_key;

-- A customer may hold the same plan on two wallets, but not twice on one.
alter table subscriptions
  add constraint subscriptions_user_product_token_key
  unique (user_id, product_id, payment_token_id);

-- Existing duplicate periods, if any, are collapsed first — keeping the oldest
-- row, which is the charge that actually ran.
delete from subscription_charges c
using subscription_charges keep
where c.subscription_id = keep.subscription_id
  and c.period_start    = keep.period_start
  -- id breaks the tie when two rows share a timestamp, so exactly one survives
  and (c.created_at, c.id) > (keep.created_at, keep.id);

alter table subscription_charges
  add constraint subscription_charges_period_key
  unique (subscription_id, period_start);

-- >>> migrations/0009_operations_and_log_keys.sql

-- ===========================================================================
-- Rafiq — name the operation on every gateway exchange, and make the API log
--         searchable by the two references a tester actually has
--
-- Two additions, both in service of "what step is this payment on?".
--
--  1. `transactions.kind` says what a call was *about* (a payment, a
--     tokenization) but not what it *did*. Initiate and verify are both
--     `kind = 'payment'`, so a breadcrumb could only guess at the step by
--     counting rows and reading tea leaves out of the request payload. The
--     operation is known at the call site, so it is recorded there instead.
--
--  2. The API log could be searched by URL, operation and gateway code — none
--     of which narrow anything down when every call is `collection.verify`
--     against the same host. The two references that *do* identify one
--     conversation are the gateway's `transactionId` and our own `userKey`,
--     and both were buried inside jsonb. They are lifted into their own
--     columns on the way in, so the search is an indexed equality rather than
--     a scan through every stored body.
-- ===========================================================================

-- Every table below is unqualified, as everywhere else in this directory. Said
-- explicitly so a client with a different default cannot turn "wrong schema"
-- into "relation does not exist" — which reads exactly like a missing table.
set search_path = public;

-- --- transactions.operation -------------------------------------------------
alter table transactions add column if not exists operation text;

comment on column transactions.operation is
  'The gateway call this row records: initiate | verify | finalize | direct_payment | inquiry | refund | delink | postback. Set at the call site; null on rows written before migration 0009.';

create index if not exists transactions_operation_idx
  on transactions (operation, created_at desc);

-- Best-effort backfill. `kind` settles three of them outright; the rest are
-- inferred from the payload we actually sent, which is the only evidence left.
-- Initiate and a Non-OTP verify are genuinely indistinguishable by payload —
-- both carry msisdn and transactionType and nothing else — so the order's
-- channel breaks that tie, and rows with no order stay null rather than guess.
update transactions t
   set operation = case
     when t.kind = 'delink'         then 'delink'
     when t.kind = 'refund'         then 'refund'
     when t.kind = 'direct_payment' then 'direct_payment'
     when t.request ->> 'sourceId'      is not null then 'direct_payment'
     when t.request ->> 'otp'           is not null then 'verify'
     when t.request ->> 'orderId'       is not null
      and t.request ->> 'msisdn'        is not null then 'finalize'
     when t.request ->> 'transactionId' is not null
      and t.request ->> 'msisdn'        is null     then 'inquiry'
     when t.request ->> 'transactionId' is not null then 'verify'
     when t.request is null                         then 'postback'
     -- A correlated read rather than a join: a row with no order must not be
     -- paired with an arbitrary one, which is what `or order_id is null` in a
     -- FROM clause would silently do.
     when (select o.channel from orders o where o.id = t.order_id)
            = 'wallet_non_otp'                      then 'verify'
     when t.request ->> 'transactionType' is not null then 'initiate'
     else null
   end
 where t.operation is null;

-- --- api_logs: the two references worth searching by ------------------------
alter table api_logs add column if not exists transaction_id text;
alter table api_logs add column if not exists user_key text;

comment on column api_logs.transaction_id is
  'The gateway transactionId seen anywhere in this exchange. Lifted out of the bodies at write time so it can be indexed.';
comment on column api_logs.user_key is
  'Our own reference for the exchange — userKey on wallet calls, orderId on hosted and finalize calls.';

create index if not exists api_logs_transaction_id_idx
  on api_logs (transaction_id, created_at desc);
create index if not exists api_logs_user_key_idx
  on api_logs (user_key, created_at desc);

-- Backfill from the stored bodies. Inquiry nests its answer one level down,
-- hence the third branch on each.
update api_logs
   set transaction_id = coalesce(
         request_body  ->> 'transactionId',
         response_body ->> 'transactionId',
         response_body -> 'transaction' ->> 'transactionId'
       ),
       user_key = coalesce(
         request_body  ->> 'userKey',
         request_body  ->> 'orderId',
         request_body  ->> 'OrderId',
         response_body ->> 'userKey',
         response_body ->> 'orderId'
       )
 where transaction_id is null
   and user_key is null;

-- >>> migrations/0010_tokenization_sequence.sql

-- ===========================================================================
-- Rafiq — which sequence tokenization runs
--
-- Guide §2 says tokenization is *exempt* from the flow split: linking a wallet
-- always runs `initiate` → `verify` with an OTP, on both flows. The app was
-- built to that, and hard-coded it.
--
-- The gateway at 3.127.43.66:8001 disagrees. Probed directly:
--
--   initiate  transactionType 8, MID 7000333  ->  0015 Invalid-Flow
--   initiate  transactionType 8, MID 7000222  ->  0015 Invalid-Flow
--   initiate  transactionType 0, MID 7000333  ->  0000 Success + transactionId
--   verify    transactionType 8, no otp       ->  0011 Invalid-OTP
--   verify    transactionType 8, with otp     ->  sourceId minted
--
-- So `initiate` is refused whenever transactionType is 8, on every merchant,
-- whatever flow it is on — while `verify` alone mints the token. Note the third
-- line: the same MID accepts `initiate` for an ordinary payment, so this is not
-- a merchant provisioned on Non-OTP. It is tokenization specifically.
--
-- Which of the two is true of *your* gateway is a fact about the deployment, not
-- a preference, so it becomes a setting rather than a guess or a retry. The
-- default is `initiate_verify` — the documented behaviour — so a gateway that
-- follows the guide is unaffected by this migration.
-- ===========================================================================

set search_path = public;

alter table gateway_settings
  add column if not exists tokenization_sequence text
    check (tokenization_sequence is null
           or tokenization_sequence in ('initiate_verify', 'verify_only'));

comment on column gateway_settings.tokenization_sequence is
  'How an Easypaisa wallet link runs: initiate_verify (guide §2 — initiate sends the OTP, verify redeems it) or verify_only (initiate answers 0015 for transactionType 8; verify with an OTP mints the token on its own). Null falls back to COLLECTION_TOKENIZATION_SEQUENCE, then to initiate_verify.';

-- This deployment's gateway is the verify_only kind, as probed above. Set only
-- where nothing has been chosen, so /settings stays the authority.
update gateway_settings
   set tokenization_sequence = coalesce(tokenization_sequence, 'verify_only')
 where id;

-- >>> migrations/0011_simpaisa_environments_merchants.sql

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

-- >>> migrations/0012_simpaisa_keys_certs_remittances.sql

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

-- >>> migrations/0013_lock_admin_flag.sql

-- ===========================================================================
-- Rafiq — stop users from making themselves admin
--
-- `profiles_self` (0001) lets a signed-in user write their own profile row,
-- and since 0002 that row carries `is_admin`. With the publishable key, which
-- is in every browser by design, anyone could sign up and run
--   update profiles set is_admin = true where id = auth.uid()
-- and gain the Remittance console, merchant keys and Send.
--
-- Two locks, either of which is enough on its own:
--   1. Grants: a signed-in user may update only full_name and msisdn, and may
--      not insert or delete profile rows. The sign-up trigger creates the row.
--   2. Trigger: is_admin cannot change unless the change comes from the SQL
--      editor (postgres) or the server's secret key (service_role).
-- ===========================================================================

-- 1. Column-level grants ------------------------------------------------------
revoke insert, update, delete on profiles from anon, authenticated;
-- Supabase grants select by default; stated here so the update below works anyway.
grant select on profiles to authenticated;
grant update (full_name, msisdn) on profiles to authenticated;

-- Reads and own-row updates only. The old policy also covered insert and delete.
drop policy if exists profiles_self on profiles;

create policy profiles_self_read on profiles
  for select using (auth.uid() = id);

create policy profiles_self_update on profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- 2. Guard on the flag itself -------------------------------------------------
create function profiles_guard_is_admin() returns trigger
language plpgsql as $$
begin
  if new.is_admin is distinct from old.is_admin
     and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'is_admin can only be changed by an administrator in the database';
  end if;
  return new;
end;
$$;

create trigger profiles_guard_is_admin before update on profiles
  for each row execute function profiles_guard_is_admin();

-- >>> seed.sql

-- Demo catalogue. Prices are PKR with at most 2 decimals — the gateway
-- rejects anything else with 0002 Invalid-Product/Amount.

insert into products (slug, name, description, image_url, price, kind, interval_days) values
  ('wireless-earbuds', 'Wireless Earbuds',
   'Bluetooth 5.3 earbuds with charging case and 24h total playback.',
   'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=800&q=80',
   150.00, 'one_time', null),

  ('power-bank-20k', '20,000 mAh Power Bank',
   'Dual USB-C PD output, charges a phone four times over.',
   'https://images.unsplash.com/photo-1609091839311-d5365f9ff1c5?w=800&q=80',
   100.00, 'one_time', null),

  ('smart-watch', 'Smart Watch Series 4',
   'AMOLED display, heart-rate and SpO2 tracking, 7-day battery.',
   'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=800&q=80',
   200.00, 'one_time', null),

  ('usb-c-cable-2m', 'USB-C Braided Cable (2m)',
   '60W fast-charge braided cable, tangle free.',
   'https://images.unsplash.com/photo-1601524909162-ae8725290836?w=800&q=80',
   5.00, 'one_time', null),

  ('laptop-sleeve', 'Laptop Sleeve 14"',
   'Water-resistant padded sleeve with an accessory pocket.',
   'https://images.unsplash.com/photo-1547949003-9792a18a2601?w=800&q=80',
   50.00, 'one_time', null),

  ('rafiq-plus-monthly', 'Rafiq Plus — Monthly',
   'Free delivery, early access to drops and priority support. Charged every 30 days to your saved wallet.',
   'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=800&q=80',
   30.00, 'subscription', 30),

  ('rafiq-plus-weekly', 'Rafiq Plus — Weekly',
   'All of Rafiq Plus, billed every 7 days. Cancel any time.',
   'https://images.unsplash.com/photo-1556742502-ec7c0e9f34b1?w=800&q=80',
   10.00, 'subscription', 7);
