create table if not exists public.agenda_notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  message text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.agenda_notification_reads (
  notification_id uuid not null references public.agenda_notifications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

create index if not exists agenda_notifications_tenant_created_idx
  on public.agenda_notifications (tenant_id, created_at desc, id desc);

alter table public.agenda_notifications enable row level security;
alter table public.agenda_notification_reads enable row level security;

drop policy if exists agenda_notifications_select on public.agenda_notifications;
create policy agenda_notifications_select on public.agenda_notifications for select to authenticated
  using (public.current_user_is_superadmin() or tenant_id = (select public.current_user_tenant_id()));

drop policy if exists agenda_notification_reads_select on public.agenda_notification_reads;
create policy agenda_notification_reads_select on public.agenda_notification_reads for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (select 1 from public.agenda_notifications n where n.id = notification_id)
  );

drop policy if exists agenda_notification_reads_insert on public.agenda_notification_reads;
create policy agenda_notification_reads_insert on public.agenda_notification_reads for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.agenda_notifications n where n.id = notification_id)
  );

revoke all on public.agenda_notifications, public.agenda_notification_reads from public, anon, authenticated;
grant select on public.agenda_notifications, public.agenda_notification_reads to authenticated;
grant insert on public.agenda_notification_reads to authenticated;

create or replace function public.record_agenda_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.data->'events' is distinct from old.data->'events' then
    insert into public.agenda_notifications (tenant_id, actor_id, message)
    values (new.tenant_id, auth.uid(), 'Agendamento ou bloqueio alterado.');
  end if;
  if new.data->'hours' is distinct from old.data->'hours' then
    insert into public.agenda_notifications (tenant_id, actor_id, message)
    values (new.tenant_id, auth.uid(), 'Disponibilidade da agenda alterada.');
  end if;
  return new;
end;
$$;

revoke all on function public.record_agenda_notification() from public, anon, authenticated;
drop trigger if exists lmc_agenda_notification on public.tenant_data;
create trigger lmc_agenda_notification after update of data on public.tenant_data
  for each row execute function public.record_agenda_notification();

create or replace function public.list_agenda_notifications(p_limit integer default 25, p_offset integer default 0)
returns table (
  id uuid, tenant_name text, message text, created_at timestamptz,
  is_read boolean, unread_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with visible as (
    select n.id, t.name as tenant_name, n.message, n.created_at,
      (r.notification_id is not null) as is_read
    from public.agenda_notifications n
    join public.tenants t on t.id = n.tenant_id
    left join public.agenda_notification_reads r
      on r.notification_id = n.id and r.user_id = (select auth.uid())
  )
  select v.id, v.tenant_name, v.message, v.created_at, v.is_read,
    (select count(*) from visible where not visible.is_read)
  from visible v
  order by v.created_at desc, v.id desc
  limit greatest(1, least(coalesce(p_limit, 25), 100))
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.list_agenda_notifications(integer, integer) from public, anon;
grant execute on function public.list_agenda_notifications(integer, integer) to authenticated;
