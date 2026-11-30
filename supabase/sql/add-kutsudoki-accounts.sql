-- ID/password accounts. No user email address is collected or mailed.
-- Apply using the SQL Editor before deploying kutsudoki-account.
begin;

create table if not exists public.kutsudoki_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  login_id text not null unique check (login_id ~ '^[a-z0-9_-]{4,32}$'),
  auth_alias text not null unique check (auth_alias like '%@accounts.kutsudoki.invalid'),
  auth_version uuid not null,
  contributor_id uuid not null default gen_random_uuid(),
  recovery_hash text not null check (recovery_hash ~ '^[0-9a-f]{64}$'),
  recovery_lease uuid,
  recovery_lease_until timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.kutsudoki_records (
  user_id uuid not null references public.kutsudoki_accounts(user_id) on delete cascade,
  id uuid not null,
  record jsonb not null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (jsonb_typeof(record) = 'object' and octet_length(record::text) <= 4096),
  check (record ->> 'id' = id::text),
  check (char_length(record ->> 'shoeName') between 2 and 80),
  check (char_length(record ->> 'manufacturer') <= 40),
  check (char_length(record ->> 'modelName') between 2 and 80),
  check (char_length(record ->> 'pairLabel') <= 40),
  check (record ->> 'lifecycle' in ('active', 'retired')),
  check (jsonb_typeof(record -> 'distance') = 'number'),
  check ((record ->> 'distance')::numeric between 0 and 3000),
  check (record ->> 'lifecycle' = 'active' or (record ->> 'distance')::numeric >= 10),
  check (record ->> 'shareStatus' in ('private', 'failed', 'shared')),
  check (record ?& array['id','shoeName','manufacturer','modelName','pairLabel','lifecycle','distance','shareStatus','createdAt','structuredNames','pendingUpdate']),
  check (jsonb_typeof(record -> 'id') = 'string' and jsonb_typeof(record -> 'shoeName') = 'string'
    and jsonb_typeof(record -> 'manufacturer') = 'string' and jsonb_typeof(record -> 'modelName') = 'string'
    and jsonb_typeof(record -> 'pairLabel') = 'string' and jsonb_typeof(record -> 'lifecycle') = 'string'
    and jsonb_typeof(record -> 'shareStatus') = 'string' and jsonb_typeof(record -> 'createdAt') = 'string'),
  check (jsonb_typeof(record -> 'structuredNames') = 'boolean' and jsonb_typeof(record -> 'pendingUpdate') = 'boolean')
);

create table if not exists public.kutsudoki_rate_limits (
  bucket_key text primary key check (char_length(bucket_key) <= 100),
  attempts integer not null check (attempts > 0),
  resets_at timestamptz not null
);
create index if not exists kutsudoki_rate_limits_expiry_idx on public.kutsudoki_rate_limits(resets_at);

alter table public.kutsudoki_accounts enable row level security;
alter table public.kutsudoki_records enable row level security;
alter table public.kutsudoki_rate_limits enable row level security;
revoke all on public.kutsudoki_accounts, public.kutsudoki_records, public.kutsudoki_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.kutsudoki_accounts, public.kutsudoki_rate_limits to service_role;
grant select on public.kutsudoki_records to authenticated;

-- Compare the signed token's version with the current account. Recovery
-- invalidates old access tokens immediately, not just their refresh tokens.
create or replace function public.kutsudoki_session_is_current()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.kutsudoki_accounts a
     where a.user_id = (select auth.uid())
       and a.auth_version::text = (select auth.jwt() -> 'app_metadata' ->> 'kutsudoki_version')
  );
$$;
revoke all on function public.kutsudoki_session_is_current() from public, anon;
grant execute on function public.kutsudoki_session_is_current() to authenticated;

drop policy if exists kutsudoki_read_own_records on public.kutsudoki_records;
create policy kutsudoki_read_own_records on public.kutsudoki_records for select to authenticated
  using (user_id = (select auth.uid()) and (select public.kutsudoki_session_is_current()));

-- There are deliberately no direct INSERT/UPDATE/DELETE grants. These RPCs
-- derive ownership from the verified JWT, and enforce optimistic concurrency.
create or replace function public.save_kutsudoki_record(p_record jsonb, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  record_id uuid;
  old_row public.kutsudoki_records%rowtype;
  saved public.kutsudoki_records%rowtype;
begin
  if owner_id is null or not public.kutsudoki_session_is_current() then
    raise insufficient_privilege using message = 'Authentication required';
  end if;
  if p_expected_version is null or p_expected_version < 0 or jsonb_typeof(p_record) <> 'object' then
    raise invalid_parameter_value using message = 'Invalid record';
  end if;
  record_id := (p_record ->> 'id')::uuid;
  if record_id is null then raise invalid_parameter_value using message = 'Invalid record'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  select * into old_row from public.kutsudoki_records where user_id = owner_id and id = record_id for update;
  if found then
    if old_row.record = p_record then
      return jsonb_build_object('record', old_row.record || jsonb_build_object('cloudVersion', old_row.version));
    end if;
    if old_row.version <> p_expected_version then return jsonb_build_object('conflict', true); end if;
    if old_row.record ->> 'lifecycle' = 'retired' and p_record ->> 'lifecycle' <> 'retired' then
      raise invalid_parameter_value using message = 'Completed records cannot become active';
    end if;
    update public.kutsudoki_records set record = p_record, version = version + 1, updated_at = now()
     where user_id = owner_id and id = record_id returning * into saved;
  else
    if p_expected_version <> 0 then return jsonb_build_object('conflict', true); end if;
    if (select count(*) from public.kutsudoki_records where user_id = owner_id) >= 1000 then
      raise program_limit_exceeded using message = 'Record limit reached';
    end if;
    insert into public.kutsudoki_records(user_id, id, record, created_at)
      values(owner_id, record_id, p_record, (p_record ->> 'createdAt')::timestamptz) returning * into saved;
  end if;
  return jsonb_build_object('record', saved.record || jsonb_build_object('cloudVersion', saved.version));
end;
$$;
revoke all on function public.save_kutsudoki_record(jsonb, integer) from public, anon;
grant execute on function public.save_kutsudoki_record(jsonb, integer) to authenticated;

create or replace function public.delete_kutsudoki_record(p_id uuid, p_expected_version integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare owner_id uuid := auth.uid(); deleted_id uuid;
begin
  if owner_id is null or not public.kutsudoki_session_is_current() then
    raise insufficient_privilege using message = 'Authentication required';
  end if;
  delete from public.kutsudoki_records where user_id = owner_id and id = p_id and version = p_expected_version returning id into deleted_id;
  return deleted_id is not null;
end;
$$;
revoke all on function public.delete_kutsudoki_record(uuid, integer) from public, anon;
grant execute on function public.delete_kutsudoki_record(uuid, integer) to authenticated;

create or replace function public.take_kutsudoki_rate_limit(p_key text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare used integer; clock timestamptz := clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 10000 or p_seconds is null or p_seconds not between 1 and 86400 or p_key is null or char_length(p_key) > 100 then
    raise invalid_parameter_value;
  end if;
  delete from public.kutsudoki_rate_limits where bucket_key in (
    select bucket_key from public.kutsudoki_rate_limits where resets_at < clock order by resets_at limit 100
  );
  insert into public.kutsudoki_rate_limits as bucket(bucket_key, attempts, resets_at)
    values(p_key, 1, clock + make_interval(secs => p_seconds))
  on conflict(bucket_key) do update set
    attempts = case when bucket.resets_at <= clock then 1 else least(bucket.attempts + 1, 10001) end,
    resets_at = case when bucket.resets_at <= clock then clock + make_interval(secs => p_seconds) else bucket.resets_at end
  returning attempts into used;
  return used <= p_limit;
end;
$$;
revoke all on function public.take_kutsudoki_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.take_kutsudoki_rate_limit(text, integer, integer) to service_role;

-- Reserve a recovery code briefly. Do not consume it until Auth password,
-- signed session version and global refresh-token revocation have succeeded.
create or replace function public.begin_kutsudoki_recovery(p_login_id text, p_hash text, p_lease uuid)
returns table(user_id uuid, auth_alias text, auth_version uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query update public.kutsudoki_accounts a
     set recovery_lease = p_lease, recovery_lease_until = now() + interval '2 minutes'
   where a.login_id = p_login_id and a.recovery_hash = p_hash
     and (a.recovery_lease is null or a.recovery_lease_until < now())
  returning a.user_id, a.auth_alias, a.auth_version;
end;
$$;
create or replace function public.finish_kutsudoki_recovery(p_user_id uuid, p_lease uuid, p_hash text, p_version uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare changed uuid;
begin
  update public.kutsudoki_accounts set recovery_hash = p_hash, auth_version = p_version,
    recovery_lease = null, recovery_lease_until = null
   where user_id = p_user_id and recovery_lease = p_lease returning user_id into changed;
  return changed is not null;
end;
$$;
create or replace function public.cancel_kutsudoki_recovery(p_user_id uuid, p_lease uuid)
returns void language sql security definer set search_path = '' as $$
  update public.kutsudoki_accounts set recovery_lease = null, recovery_lease_until = null
   where user_id = p_user_id and recovery_lease = p_lease;
$$;
revoke all on function public.begin_kutsudoki_recovery(text, text, uuid) from public, anon, authenticated;
revoke all on function public.finish_kutsudoki_recovery(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.cancel_kutsudoki_recovery(uuid, uuid) from public, anon, authenticated;
grant execute on function public.begin_kutsudoki_recovery(text, text, uuid) to service_role;
grant execute on function public.finish_kutsudoki_recovery(uuid, uuid, text, uuid) to service_role;
grant execute on function public.cancel_kutsudoki_recovery(uuid, uuid) to service_role;
notify pgrst, 'reload schema';
commit;
