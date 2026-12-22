insert into public.tenants (id, name) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224c1', 'Teste push A'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224c2', 'Teste push B');
insert into auth.users (id, email) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224d1', 'lmc-push-a@example.test'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224d2', 'lmc-push-b@example.test');
update public.profiles set role = 'admin', tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224c1'
where id = 'de8d7907-4e27-44c5-b5c5-cacba15224d1';
update public.profiles set role = 'admin', tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224c2'
where id = 'de8d7907-4e27-44c5-b5c5-cacba15224d2';

insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key, created_at) values
  ('de8d7907-4e27-44c5-b5c5-cacba15224d1', 'https://fcm.googleapis.com/lmc-test-a', 'key', 'auth', now() - interval '1 minute'),
  ('de8d7907-4e27-44c5-b5c5-cacba15224d2', 'https://fcm.googleapis.com/lmc-test-b', 'key', 'auth', now() - interval '1 minute');

insert into public.tenant_data (tenant_id, data)
select 'de8d7907-4e27-44c5-b5c5-cacba15224c1',
  jsonb_build_object('events', jsonb_build_array(
    jsonb_build_object('kind', 'Atendimento', 'status', 'Confirmado',
      'date', to_char((now() + interval '30 minutes') at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
      'start', to_char((now() + interval '30 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI')),
    jsonb_build_object('kind', 'Atendimento', 'status', 'Cancelado',
      'date', to_char((now() + interval '30 minutes') at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
      'start', to_char((now() + interval '30 minutes') at time zone 'America/Sao_Paulo', 'HH24:MI'))
  ));
insert into public.agenda_notifications (tenant_id, message)
values ('de8d7907-4e27-44c5-b5c5-cacba15224c1', 'Teste');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'de8d7907-4e27-44c5-b5c5-cacba15224d1', true);
do $$
begin
  if (select count(*) from public.push_subscriptions) <> 1 then
    raise exception 'A inscrição deve ser visível somente ao respectivo usuário';
  end if;
  begin
    insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key)
    values ('de8d7907-4e27-44c5-b5c5-cacba15224d2', 'https://fcm.googleapis.com/other', 'key', 'auth');
    raise exception 'Não deve ser permitido criar inscrição para outro usuário';
  exception when insufficient_privilege then
    null;
  end;
  perform public.push_enqueue_test('https://fcm.googleapis.com/lmc-test-a');
  begin
    perform public.push_enqueue_test('https://fcm.googleapis.com/lmc-test-b');
    raise exception 'Não deve ser permitido testar a inscrição de outro usuário';
  exception when raise_exception then
    if sqlerrm = 'Não deve ser permitido testar a inscrição de outro usuário' then raise; end if;
  end;
  begin
    perform public.push_enqueue_test('https://fcm.googleapis.com/lmc-test-a');
    raise exception 'O teste deve respeitar o limite de frequência';
  exception when raise_exception then
    if sqlerrm = 'O teste deve respeitar o limite de frequência' then raise; end if;
  end;
end $$;
reset role;

create temporary table push_test_claims as select * from public.push_collect_and_claim(25);
do $$
begin
  if (select count(*) from push_test_claims) <> 3
    or (select count(*) from push_test_claims where kind = 'change') <> 1
    or (select count(*) from push_test_claims where kind = 'reminder') <> 1
    or (select count(*) from push_test_claims where kind = 'test') <> 1
    or exists (select 1 from push_test_claims where endpoint <> 'https://fcm.googleapis.com/lmc-test-a')
  then
    raise exception 'Avisos devem ser individuais, isolados por empresa e sem lembrete de cancelamento';
  end if;
  if exists (select 1 from public.push_collect_and_claim(25)) then
    raise exception 'Trabalhos já reservados não podem ser enviados novamente';
  end if;
end $$;

update public.push_jobs set retry_after = now()
where id in (select job_id from push_test_claims where kind = 'reminder');
update public.tenant_data
set data = jsonb_set(data, '{events,0,status}', to_jsonb('Cancelado'::text))
where tenant_id = 'de8d7907-4e27-44c5-b5c5-cacba15224c1';
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(25) where kind = 'reminder') then
    raise exception 'Um atendimento cancelado não deve gerar lembrete pendente';
  end if;
end $$;
