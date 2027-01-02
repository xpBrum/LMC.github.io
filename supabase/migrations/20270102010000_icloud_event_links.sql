create table lmc_icloud_private.event_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  calendar_url text not null check (length(calendar_url) <= 2048 and
    calendar_url ~* '^https://(caldav|p[0-9]+-caldav)\.icloud\.com(/[^?#]*)?(\?[^#]*)?$'),
  local_kind text not null check (local_kind in ('atendimento', 'demanda', 'followup', 'serie', 'externo')),
  local_id text not null check (length(btrim(local_id)) between 1 and 512),
  remote_url text not null check (length(remote_url) <= 2048 and
    remote_url ~* '^https://(caldav|p[0-9]+-caldav)\.icloud\.com(/[^?#]*)?(\?[^#]*)?$'),
  remote_uid text not null check (length(btrim(remote_uid)) between 1 and 1024),
  local_fingerprint text not null check (length(local_fingerprint) between 1 and 8192),
  remote_fingerprint text not null check (length(remote_fingerprint) between 1 and 8192),
  remote_etag text not null check (length(btrim(remote_etag)) between 1 and 1024),
  version integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (tenant_id, calendar_url, local_kind, local_id),
  unique (tenant_id, calendar_url, remote_url),
  unique (tenant_id, calendar_url, remote_uid)
);
revoke all on lmc_icloud_private.event_links from public, anon, authenticated, service_role;

create function lmc_icloud_private.require_connected(p_tenant uuid, p_calendar_url text)
returns void
language plpgsql
set search_path = pg_catalog
as $$
begin
  perform 1 from public.tenants t where t.id = p_tenant and t.active for update;
  if not found then
    raise exception 'Tenant not found or inactive';
  end if;
  perform 1 from lmc_icloud_private.connections c
    where c.tenant_id = p_tenant and c.calendar_url = p_calendar_url;
  if not found then
    raise exception 'Calendar is not connected';
  end if;
end;
$$;
revoke all on function lmc_icloud_private.require_connected(uuid, text) from public, anon, authenticated, service_role;

create function public.lmc_icloud_list_links(p_tenant uuid, p_calendar_url text)
returns table (
  id uuid, local_kind text, local_id text, remote_url text, remote_uid text,
  local_fingerprint text, remote_fingerprint text, remote_etag text, version integer
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  return query
    select l.id, l.local_kind, l.local_id, l.remote_url, l.remote_uid,
      l.local_fingerprint, l.remote_fingerprint, l.remote_etag, l.version
    from lmc_icloud_private.event_links l
    where l.tenant_id = p_tenant and l.calendar_url = p_calendar_url
    order by l.id;
end;
$$;

create function public.lmc_icloud_create_link(
  p_tenant uuid, p_calendar_url text, p_local_kind text, p_local_id text,
  p_remote_url text, p_remote_uid text, p_local_fingerprint text,
  p_remote_fingerprint text, p_remote_etag text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_id uuid;
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  insert into lmc_icloud_private.event_links (
    tenant_id, calendar_url, local_kind, local_id, remote_url, remote_uid,
    local_fingerprint, remote_fingerprint, remote_etag
  ) values (
    p_tenant, p_calendar_url, p_local_kind, p_local_id, p_remote_url, p_remote_uid,
    p_local_fingerprint, p_remote_fingerprint, p_remote_etag
  ) returning id into v_id;
  return v_id;
end;
$$;

create function public.lmc_icloud_update_link(
  p_tenant uuid, p_calendar_url text, p_id uuid, p_expected_version integer,
  p_local_fingerprint text, p_remote_fingerprint text, p_remote_etag text
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_version integer;
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  update lmc_icloud_private.event_links l
  set local_fingerprint = p_local_fingerprint, remote_fingerprint = p_remote_fingerprint,
    remote_etag = p_remote_etag, version = l.version + 1, updated_at = now()
  where l.tenant_id = p_tenant and l.calendar_url = p_calendar_url
    and l.id = p_id and l.version = p_expected_version
  returning l.version into v_version;
  if not found then
    raise exception 'Calendar link not found or changed';
  end if;
  return v_version;
end;
$$;

revoke all on function public.lmc_icloud_list_links(uuid, text) from public, anon, authenticated;
revoke all on function public.lmc_icloud_create_link(uuid, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.lmc_icloud_update_link(uuid, text, uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.lmc_icloud_list_links(uuid, text) to service_role;
grant execute on function public.lmc_icloud_create_link(uuid, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.lmc_icloud_update_link(uuid, text, uuid, integer, text, text, text) to service_role;
