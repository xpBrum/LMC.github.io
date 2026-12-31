-- Executar após assessoria.sql, dentro de uma transação que será revertida.
reset role;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_key) values
  ('00000000-0000-4000-8000-000000000201', 'https://fcm.googleapis.com/assessoria-permitido', 'key', 'auth'),
  ('00000000-0000-4000-8000-000000000202', 'https://fcm.googleapis.com/assessoria-negado', 'key', 'auth'),
  ('00000000-0000-4000-8000-000000000203', 'https://fcm.googleapis.com/assessoria-superadmin', 'key', 'auth'),
  ('00000000-0000-4000-8000-000000000204', 'https://fcm.googleapis.com/assessoria-outro', 'key', 'auth');
update public.assessoria_config set modalidade = 'assessoria', modulos = '{}'
where tenant_id = '00000000-0000-4000-8000-000000000101';
update public.assessoria_demandas
set execucao_em = ((now() + interval '29 minutes') at time zone 'America/Sao_Paulo')::date,
    inicio = date_trunc('minute', (now() + interval '29 minutes') at time zone 'America/Sao_Paulo')::time,
    termino = (date_trunc('minute', (now() + interval '29 minutes') at time zone 'America/Sao_Paulo') + interval '1 minute')::time,
    status = 'Programada'
where titulo = 'Demanda de teste';
insert into public.assessoria_followups (tenant_id, demanda_id, proximo_em, horario, assunto)
select d.tenant_id, d.id, d.execucao_em, d.inicio, 'Lembrete de teste'
from public.assessoria_demandas d where d.titulo = 'Demanda de teste';

create temporary table lembretes_assessoria_claims as select * from public.push_collect_and_claim(100);
delete from lembretes_assessoria_claims c where not exists (
  select 1 from public.push_jobs j where j.id = c.job_id and j.job_key like 'assessoria-%');
do $$
begin
  if (select count(*) from lembretes_assessoria_claims where endpoint = 'https://fcm.googleapis.com/assessoria-permitido') <> 2
    or (select count(*) from lembretes_assessoria_claims where endpoint = 'https://fcm.googleapis.com/assessoria-superadmin') <> 2
    or exists (select 1 from lembretes_assessoria_claims where endpoint in
      ('https://fcm.googleapis.com/assessoria-negado', 'https://fcm.googleapis.com/assessoria-outro')) then
    raise exception 'Lembretes não respeitaram atividades e permissões de assessoria: permitido %, superadmin %, negado %.',
      (select count(*) from lembretes_assessoria_claims where endpoint = 'https://fcm.googleapis.com/assessoria-permitido'),
      (select count(*) from lembretes_assessoria_claims where endpoint = 'https://fcm.googleapis.com/assessoria-superadmin'),
      (select count(*) from lembretes_assessoria_claims where endpoint in ('https://fcm.googleapis.com/assessoria-negado', 'https://fcm.googleapis.com/assessoria-outro'));
  end if;
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-%' and c.endpoint in ('https://fcm.googleapis.com/assessoria-permitido', 'https://fcm.googleapis.com/assessoria-superadmin')) then
    raise exception 'Lembrete foi reclamado duas vezes.';
  end if;
end $$;

update public.push_jobs set retry_after = now() where id in (select job_id from lembretes_assessoria_claims);
update public.assessoria_followups set status = 'Cancelado' where assunto = 'Lembrete de teste';
update public.assessoria_demandas set execucao_em = execucao_em + 1 where titulo = 'Demanda de teste';
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-%' and c.endpoint in ('https://fcm.googleapis.com/assessoria-permitido', 'https://fcm.googleapis.com/assessoria-superadmin')) then
    raise exception 'Lembrete cancelado ou reagendado continuou elegível.';
  end if;
end $$;

update public.assessoria_demandas set execucao_em = execucao_em - 1 where titulo = 'Demanda de teste';
delete from public.assessoria_acessos where user_id = '00000000-0000-4000-8000-000000000201';
update public.assessoria_config set modulos = '{"agenda":false}' where tenant_id = '00000000-0000-4000-8000-000000000101';
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-%' and c.endpoint in ('https://fcm.googleapis.com/assessoria-permitido', 'https://fcm.googleapis.com/assessoria-superadmin')) then
    raise exception 'Lembrete enviado com agenda desativada.';
  end if;
end $$;
update public.assessoria_config set modulos = '{}' where tenant_id = '00000000-0000-4000-8000-000000000101';
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-%' and c.endpoint = 'https://fcm.googleapis.com/assessoria-permitido') then
    raise exception 'Lembrete enviado após revogação de acesso.';
  end if;
end $$;
update public.assessoria_followups
set status = 'Pendente', proximo_em = ((now() + interval '28 minutes') at time zone 'America/Sao_Paulo')::date,
    horario = date_trunc('minute', (now() + interval '28 minutes') at time zone 'America/Sao_Paulo')::time
where assunto = 'Lembrete de teste';
create temporary table lembretes_reprogramados as select * from public.push_collect_and_claim(100);
delete from lembretes_reprogramados c where not exists (
  select 1 from public.push_jobs j where j.id = c.job_id and j.job_key like 'assessoria-%');
do $$
begin
  if (select count(*) from lembretes_reprogramados where endpoint = 'https://fcm.googleapis.com/assessoria-superadmin') <> 1
    or exists (select 1 from lembretes_reprogramados where endpoint = 'https://fcm.googleapis.com/assessoria-permitido') then
    raise exception 'Reprogramação não gerou um novo lembrete apenas para usuário autorizado.';
  end if;
end $$;
update public.push_jobs set retry_after = now() where id in (select job_id from lembretes_reprogramados);
update public.assessoria_config set modulos = '{"followups":false}' where tenant_id = '00000000-0000-4000-8000-000000000101';
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-%' and c.endpoint = 'https://fcm.googleapis.com/assessoria-superadmin') then
    raise exception 'Lembrete de follow-up desativado continuou elegível.';
  end if;
end $$;
