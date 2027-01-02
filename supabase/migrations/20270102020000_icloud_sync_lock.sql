create table lmc_icloud_private.sync_locks (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  acquired_at timestamptz not null default now()
);
revoke all on lmc_icloud_private.sync_locks from public, anon, authenticated, service_role;

create function lmc_icloud_private.guard_sync_connection()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if exists (select 1 from lmc_icloud_private.sync_locks l where l.tenant_id = old.tenant_id) then
    raise exception 'iCloud synchronization is in progress';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function lmc_icloud_private.guard_sync_connection() from public, anon, authenticated, service_role;
create trigger icloud_guard_connection
  before update or delete on lmc_icloud_private.connections
  for each row execute function lmc_icloud_private.guard_sync_connection();

create function lmc_icloud_private.guard_sync_tenant()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if (tg_op = 'DELETE' or (old.active and not new.active))
    and exists (select 1 from lmc_icloud_private.sync_locks l where l.tenant_id = old.id) then
    raise exception 'iCloud synchronization is in progress';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function lmc_icloud_private.guard_sync_tenant() from public, anon, authenticated, service_role;
create trigger icloud_guard_tenant
  before update of active or delete on public.tenants
  for each row execute function lmc_icloud_private.guard_sync_tenant();

create function public.lmc_icloud_acquire_sync(p_tenant uuid, p_calendar_url text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare v_token uuid;
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  insert into lmc_icloud_private.sync_locks (tenant_id) values (p_tenant)
    on conflict (tenant_id) do nothing returning token into v_token;
  if v_token is null then
    raise exception 'iCloud synchronization is already in progress or requires recovery';
  end if;
  return v_token;
end;
$$;

create function public.lmc_icloud_release_sync(p_tenant uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform 1 from public.tenants where id = p_tenant for update;
  if not found then
    raise exception 'Tenant not found';
  end if;
  delete from lmc_icloud_private.sync_locks where tenant_id = p_tenant and token = p_token;
  if not found then
    raise exception 'iCloud synchronization lock not found or token invalid';
  end if;
end;
$$;

revoke all on function public.lmc_icloud_acquire_sync(uuid, text) from public, anon, authenticated;
revoke all on function public.lmc_icloud_release_sync(uuid, uuid) from public, anon, authenticated;
grant execute on function public.lmc_icloud_acquire_sync(uuid, text) to service_role;
grant execute on function public.lmc_icloud_release_sync(uuid, uuid) to service_role;
