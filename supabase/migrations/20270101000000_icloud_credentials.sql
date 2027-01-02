-- This migration only provides server-side credential storage. It does not
-- enable the calendar integration or grant browser users access to secrets.
create schema if not exists lmc_icloud_private;
revoke all on schema lmc_icloud_private from public, anon, authenticated, service_role;

create table lmc_icloud_private.connections (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  apple_account text not null,
  calendar_url text not null,
  secret_id uuid not null unique,
  updated_at timestamptz not null default now()
);

revoke all on lmc_icloud_private.connections from public, anon, authenticated, service_role;

create function lmc_icloud_private.remove_secret()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return old;
end;
$$;

revoke all on function lmc_icloud_private.remove_secret() from public, anon, authenticated, service_role;
create trigger icloud_remove_secret
  before delete on lmc_icloud_private.connections
  for each row execute function lmc_icloud_private.remove_secret();

create function public.lmc_icloud_save_connection(
  p_tenant uuid, p_account text, p_password text, p_calendar_url text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_secret_id uuid;
begin
  if p_tenant is null or p_account is null or length(btrim(p_account)) not between 1 and 320
    or p_password is null or length(btrim(p_password)) = 0 or length(p_password) > 512
    or p_calendar_url is null or length(p_calendar_url) > 2048
    or p_calendar_url !~* '^https://(caldav|p[0-9]+-caldav)\.icloud\.com(/[^?#]*)?(\?[^#]*)?$'
  then
    raise exception 'Invalid iCloud connection';
  end if;

  perform 1 from public.tenants where id = p_tenant and active for update;
  if not found then
    raise exception 'Tenant not found or inactive';
  end if;

  select secret_id into v_secret_id
  from lmc_icloud_private.connections where tenant_id = p_tenant;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_password);
    insert into lmc_icloud_private.connections (tenant_id, apple_account, calendar_url, secret_id)
    values (p_tenant, btrim(p_account), p_calendar_url, v_secret_id);
  else
    if not exists (select 1 from vault.secrets where id = v_secret_id) then
      raise exception 'iCloud credential is missing';
    end if;
    perform vault.update_secret(v_secret_id, p_password);
    update lmc_icloud_private.connections
    set apple_account = btrim(p_account), calendar_url = p_calendar_url, updated_at = now()
    where tenant_id = p_tenant;
  end if;
end;
$$;

create function public.lmc_icloud_get_connection(p_tenant uuid)
returns table (apple_account text, password text, calendar_url text)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_account text;
  v_password text;
  v_calendar_url text;
begin
  select c.apple_account, s.decrypted_secret, c.calendar_url
  into v_account, v_password, v_calendar_url
  from lmc_icloud_private.connections c
  join public.tenants t on t.id = c.tenant_id and t.active
  left join vault.decrypted_secrets s on s.id = c.secret_id
  where c.tenant_id = p_tenant;
  if not found then
    return;
  end if;
  if v_password is null then
    raise exception 'iCloud credential is missing';
  end if;
  return query select v_account, v_password, v_calendar_url;
end;
$$;

create function public.lmc_icloud_disconnect(p_tenant uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform 1 from public.tenants where id = p_tenant for update;
  delete from lmc_icloud_private.connections where tenant_id = p_tenant;
end;
$$;

create function public.lmc_icloud_connection_status(p_tenant uuid)
returns table (apple_account text, calendar_url text)
language sql
security definer
set search_path = pg_catalog
as $$
  select c.apple_account, c.calendar_url
  from lmc_icloud_private.connections c
  join public.tenants t on t.id = c.tenant_id and t.active
  where c.tenant_id = p_tenant;
$$;

revoke all on function public.lmc_icloud_save_connection(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.lmc_icloud_get_connection(uuid) from public, anon, authenticated;
revoke all on function public.lmc_icloud_disconnect(uuid) from public, anon, authenticated;
revoke all on function public.lmc_icloud_connection_status(uuid) from public, anon, authenticated;
grant execute on function public.lmc_icloud_save_connection(uuid, text, text, text) to service_role;
grant execute on function public.lmc_icloud_get_connection(uuid) to service_role;
grant execute on function public.lmc_icloud_disconnect(uuid) to service_role;
grant execute on function public.lmc_icloud_connection_status(uuid) to service_role;
