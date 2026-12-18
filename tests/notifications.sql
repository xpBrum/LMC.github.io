begin;

insert into public.tenants (id, name) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224a1', 'LMC teste notificações A'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224a2', 'LMC teste notificações B');
insert into auth.users (id, email) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224b1', 'lmc-notificacao-a1@example.test'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224b2', 'lmc-notificacao-a2@example.test'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224b3', 'lmc-notificacao-b@example.test');
update public.profiles set role = 'admin', tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224a1'
where id in ('de8d7907-4e27-44c5-b5c5-cacba15224b1', 'de8d7907-4e27-44c5-b5c5-cacba15224b2');
update public.profiles set role = 'admin', tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224a2'
where id = 'de8d7907-4e27-44c5-b5c5-cacba15224b3';
insert into public.tenant_data (tenant_id) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224a1'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224a2');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'de8d7907-4e27-44c5-b5c5-cacba15224b1', true);
update public.tenant_data set data = jsonb_set(data, '{events}', '[{"date":"2099-01-01"}]')
where tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224a1';
update public.tenant_data set data = jsonb_set(data, '{hours,1}', '"09:00 - 12:00"')
where tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224a1';
update public.tenant_data set data = jsonb_set(data, '{clinic,name}', '"Teste"')
where tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224a1';

do $$
begin
  if (select count(*) from public.list_agenda_notifications()) <> 2 then
    raise exception 'Agenda changes must create exactly two notifications';
  end if;
  if (select min(unread_count) from public.list_agenda_notifications()) <> 2 then
    raise exception 'Both notifications must initially be unread';
  end if;
end $$;
insert into public.agenda_notification_reads (notification_id, user_id)
select id, auth.uid() from public.agenda_notifications order by id limit 1;
select set_config('lmc.test_notification_id', (select id::text from public.agenda_notifications order by id limit 1), true);
insert into public.agenda_notification_reads (notification_id, user_id)
values (current_setting('lmc.test_notification_id')::uuid, auth.uid())
on conflict (notification_id, user_id) do nothing;
do $$
begin
  if (select min(unread_count) from public.list_agenda_notifications()) <> 1 then
    raise exception 'Reading must clear only one notification';
  end if;
end $$;

select set_config('request.jwt.claim.sub', 'de8d7907-4e27-44c5-b5c5-cacba15224b2', true);
do $$
begin
  if (select min(unread_count) from public.list_agenda_notifications()) <> 2 then
    raise exception 'Read status must be individual';
  end if;
  begin
    insert into public.agenda_notification_reads (notification_id, user_id)
    values (current_setting('lmc.test_notification_id')::uuid, 'de8d7907-4e27-44c5-b5c5-cacba15224b1');
    raise exception 'Users must not mark notifications as read for another user';
  exception when insufficient_privilege then
    null;
  end;
end $$;
select set_config('request.jwt.claim.sub', 'de8d7907-4e27-44c5-b5c5-cacba15224b3', true);
do $$
begin
  if exists (select 1 from public.agenda_notifications) then
    raise exception 'Another company must not see the notifications';
  end if;
  begin
    insert into public.agenda_notification_reads (notification_id, user_id)
    values (current_setting('lmc.test_notification_id')::uuid, auth.uid());
    raise exception 'Users must not mark another company notification as read';
  exception when insufficient_privilege then
    null;
  end;
end $$;

reset role;
select set_config('request.jwt.claim.sub', (select id::text from public.profiles where role = 'superadmin' limit 1), true);
set local role authenticated;
do $$
begin
  if auth.uid() is null or (select count(*) from public.list_agenda_notifications(100, 0)
    where tenant_name = 'LMC teste notificações A') <> 2 then
    raise exception 'Superadmin must see notifications from the test company';
  end if;
end $$;

rollback;
