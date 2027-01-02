create function public.lmc_icloud_assign_event_ids(p_tenant uuid)
returns table (data_version integer, assigned_count integer)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_data jsonb;
  v_events jsonb;
  v_version integer;
  v_count integer := 0;
begin
  perform 1 from public.tenants t where t.id = p_tenant and t.active for update;
  if not found then
    raise exception 'Tenant not found or inactive';
  end if;
  select d.data, d.version into v_data, v_version
  from public.tenant_data d where d.tenant_id = p_tenant for update;
  if not found then
    raise exception 'Tenant data not found';
  end if;
  if jsonb_typeof(v_data -> 'events') is distinct from 'array' then
    raise exception 'Invalid event collection';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_data -> 'events') e
    where jsonb_typeof(e) <> 'object'
      or (e ? 'id' and jsonb_typeof(e -> 'id') not in ('string', 'null'))
      or (jsonb_typeof(e -> 'id') = 'string' and length(btrim(e ->> 'id')) = 0)
  ) then
    raise exception 'Invalid event identifier';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_data -> 'events') e
    where jsonb_typeof(e -> 'id') = 'string'
    group by e ->> 'id' having count(*) > 1
  ) then
    raise exception 'Duplicate event identifier';
  end if;
  select coalesce(jsonb_agg(
      case when e.value ->> 'id' is null
        then jsonb_set(e.value, '{id}', to_jsonb(gen_random_uuid()::text))
        else e.value end order by e.ordinality
    ), '[]'::jsonb),
    count(*) filter (where e.value ->> 'id' is null)::integer
  into v_events, v_count
  from jsonb_array_elements(v_data -> 'events') with ordinality as e(value, ordinality);
  if v_count > 0 then
    if exists (
      select 1 from jsonb_array_elements(v_events) e
      group by e ->> 'id' having count(*) > 1
    ) then
      raise exception 'Generated event identifier collision';
    end if;
    update public.tenant_data d
    set data = jsonb_set(v_data, '{events}', v_events)
    where d.tenant_id = p_tenant
    returning d.version into v_version;
  end if;
  return query select v_version, v_count;
end;
$$;

revoke all on function public.lmc_icloud_assign_event_ids(uuid) from public, anon, authenticated;
grant execute on function public.lmc_icloud_assign_event_ids(uuid) to service_role;
