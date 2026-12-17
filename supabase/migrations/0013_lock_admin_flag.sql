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
