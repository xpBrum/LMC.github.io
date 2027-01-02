create table lmc_icloud_private.sync_conflicts (
  link_id uuid primary key references lmc_icloud_private.event_links(id) on delete cascade,
  reason text not null check (reason in ('conflict', 'deletion-conflict', 'unsupported')),
  local_fingerprint text check (local_fingerprint is null or length(local_fingerprint) between 1 and 8192),
  remote_fingerprint text check (remote_fingerprint is null or length(remote_fingerprint) between 1 and 8192),
  detected_at timestamptz not null default now()
);
revoke all on lmc_icloud_private.sync_conflicts from public, anon, authenticated, service_role;

create function lmc_icloud_private.guard_conflicted_link()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if exists (select 1 from lmc_icloud_private.sync_conflicts c where c.link_id = old.id) then
    raise exception 'Calendar conflict requires resolution';
  end if;
  return new;
end;
$$;
revoke all on function lmc_icloud_private.guard_conflicted_link() from public, anon, authenticated, service_role;
create trigger icloud_guard_conflicted_link
  before update on lmc_icloud_private.event_links
  for each row execute function lmc_icloud_private.guard_conflicted_link();

create function public.lmc_icloud_record_conflict(
  p_tenant uuid, p_calendar_url text, p_link_id uuid, p_expected_version integer,
  p_reason text, p_local_fingerprint text, p_remote_fingerprint text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  if p_reason is null or p_reason not in ('conflict', 'deletion-conflict', 'unsupported')
    or (p_local_fingerprint is null and p_remote_fingerprint is null)
    or (p_reason = 'conflict' and (p_local_fingerprint is null or p_remote_fingerprint is null))
    or (p_reason = 'deletion-conflict' and (p_local_fingerprint is null) = (p_remote_fingerprint is null))
  then
    raise exception 'Invalid calendar conflict';
  end if;
  perform 1 from lmc_icloud_private.event_links l
  where l.id = p_link_id and l.tenant_id = p_tenant and l.calendar_url = p_calendar_url
    and l.version = p_expected_version;
  if not found then
    raise exception 'Calendar link not found or changed';
  end if;
  insert into lmc_icloud_private.sync_conflicts
    (link_id, reason, local_fingerprint, remote_fingerprint)
  values (p_link_id, p_reason, p_local_fingerprint, p_remote_fingerprint)
  on conflict (link_id) do update set
    reason = excluded.reason,
    local_fingerprint = excluded.local_fingerprint,
    remote_fingerprint = excluded.remote_fingerprint,
    detected_at = now();
end;
$$;

create function public.lmc_icloud_list_conflicts(p_tenant uuid, p_calendar_url text)
returns table (
  link_id uuid, local_kind text, local_id text, remote_url text, reason text,
  local_fingerprint text, remote_fingerprint text, detected_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  perform lmc_icloud_private.require_connected(p_tenant, p_calendar_url);
  return query
    select l.id, l.local_kind, l.local_id, l.remote_url, c.reason,
      c.local_fingerprint, c.remote_fingerprint, c.detected_at
    from lmc_icloud_private.sync_conflicts c
    join lmc_icloud_private.event_links l on l.id = c.link_id
    where l.tenant_id = p_tenant and l.calendar_url = p_calendar_url
    order by c.detected_at, l.id;
end;
$$;

revoke all on function public.lmc_icloud_record_conflict(uuid, text, uuid, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.lmc_icloud_list_conflicts(uuid, text) from public, anon, authenticated;
grant execute on function public.lmc_icloud_record_conflict(uuid, text, uuid, integer, text, text, text) to service_role;
grant execute on function public.lmc_icloud_list_conflicts(uuid, text) to service_role;
