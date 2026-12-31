-- Executar após assessoria.sql e assessoria_lembretes.sql, em transação revertida.
reset role;
insert into public.assessoria_acessos (tenant_id, user_id)
values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201')
on conflict do nothing;
update public.assessoria_config set modalidade = 'assessoria', modulos = '{}'
where tenant_id = '00000000-0000-4000-8000-000000000101';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  demanda bigint;
  serie uuid;
  hoje date := ((now() + interval '29 minutes') at time zone 'America/Sao_Paulo')::date;
  horario time := date_trunc('minute', (now() + interval '29 minutes') at time zone 'America/Sao_Paulo')::time;
  fim time := (date_trunc('minute', (now() + interval '29 minutes') at time zone 'America/Sao_Paulo') + interval '1 minute')::time;
  bloqueado boolean := false;
begin
  select id into demanda from public.assessoria_demandas where titulo = 'Outra demanda';
  insert into public.assessoria_series (tenant_id, demanda_id, frequencia, inicio_em, inicio, termino)
  values ('00000000-0000-4000-8000-000000000101', demanda, 'Semanal', hoje - 7, horario, fim)
  returning id into serie;
  perform set_config('test.serie', serie::text, true);
  perform set_config('test.hoje', hoje::text, true);
  begin
    insert into public.assessoria_ocorrencias (tenant_id, serie_id, original_em, data)
    values ('00000000-0000-4000-8000-000000000101', serie, hoje + 1, hoje + 1);
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Data original fora da série foi aceita.'; end if;
  if not exists (select 1 from public.assessoria_historico where demanda_id = demanda and tipo = 'Série recorrente') then
    raise exception 'A criação da série não foi registrada no histórico.';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from public.assessoria_series where id = current_setting('test.serie')::uuid) then
    raise exception 'Série exposta a administrador não autorizado.';
  end if;
  begin
    insert into public.assessoria_ocorrencias (tenant_id, serie_id, original_em, data)
    values ('00000000-0000-4000-8000-000000000101', current_setting('test.serie')::uuid,
      current_setting('test.hoje')::date, current_setting('test.hoje')::date);
    raise exception 'Administrador não autorizado alterou ocorrência.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare s public.assessoria_series%rowtype;
begin
  select * into s from public.assessoria_series where id = current_setting('test.serie')::uuid;
  insert into public.assessoria_ocorrencias (tenant_id, serie_id, original_em, data, inicio, termino, cancelada)
  values (s.tenant_id, s.id, current_setting('test.hoje')::date, current_setting('test.hoje')::date,
    s.inicio, s.termino, true);
  if not exists (select 1 from public.assessoria_historico where demanda_id = s.demanda_id and tipo = 'Ocorrência') then
    raise exception 'A alteração individual não foi registrada no histórico.';
  end if;
end $$;
reset role;
do $$
begin
  if not public.assessoria_data_ocorre('2026-01-31', null, 'Mensal', '2026-03-31')
    or public.assessoria_data_ocorre('2026-01-31', null, 'Mensal', '2026-02-28')
    or public.assessoria_data_ocorre('2026-06-01', '2026-06-08', 'Semanal', '2026-06-15') then
    raise exception 'Regra de repetição inválida.';
  end if;
  if exists (select 1 from public.push_atividades_assessoria()
    where job_key like 'assessoria-serie:' || current_setting('test.serie') || ':%') then
    raise exception 'Ocorrência cancelada continuou elegível para lembrete.';
  end if;
end $$;
update public.assessoria_ocorrencias
set cancelada = false
where serie_id = current_setting('test.serie')::uuid and original_em = current_setting('test.hoje')::date;
create temporary table recorrencia_claims as select * from public.push_collect_and_claim(100);
delete from recorrencia_claims c where not exists (
  select 1 from public.push_jobs j where j.id = c.job_id
    and j.job_key like 'assessoria-serie:' || current_setting('test.serie') || ':%');
do $$
begin
  if (select count(*) from recorrencia_claims where endpoint = 'https://fcm.googleapis.com/assessoria-permitido') <> 1
    or (select count(*) from recorrencia_claims where endpoint = 'https://fcm.googleapis.com/assessoria-superadmin') <> 1
    or exists (select 1 from recorrencia_claims where endpoint in ('https://fcm.googleapis.com/assessoria-negado', 'https://fcm.googleapis.com/assessoria-outro')) then
    raise exception 'Lembrete de ocorrência não respeitou as permissões.';
  end if;
end $$;
update public.push_jobs set retry_after = now() where id in (select job_id from recorrencia_claims);
update public.assessoria_ocorrencias
set data = data + 1
where serie_id = current_setting('test.serie')::uuid and original_em = current_setting('test.hoje')::date;
do $$
begin
  if exists (select 1 from public.push_collect_and_claim(100) c join public.push_jobs j on j.id = c.job_id
    where j.job_key like 'assessoria-serie:' || current_setting('test.serie') || ':%') then
    raise exception 'Ocorrência reagendada gerou lembrete antigo.';
  end if;
end $$;
update public.assessoria_config set modulos = '{"demandas":false}'
where tenant_id = '00000000-0000-4000-8000-000000000101';
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare afetados integer;
begin
  if not exists (select 1 from public.assessoria_series where id = current_setting('test.serie')::uuid) then
    raise exception 'Série vinculada deixou de ser consultável com demanda desativada.';
  end if;
  update public.assessoria_series set frequencia = 'Diária' where id = current_setting('test.serie')::uuid;
  get diagnostics afetados = row_count;
  if afetados <> 0 then raise exception 'Série alterada com demanda desativada.'; end if;
  update public.assessoria_ocorrencias set cancelada = true where serie_id = current_setting('test.serie')::uuid;
  get diagnostics afetados = row_count;
  if afetados <> 0 then raise exception 'Ocorrência alterada com demanda desativada.'; end if;
end $$;
reset role;
update public.assessoria_config set modulos = '{"agenda":false}'
where tenant_id = '00000000-0000-4000-8000-000000000101';
set local role authenticated;
do $$
declare afetados integer;
begin
  update public.assessoria_series set frequencia = 'Diária' where id = current_setting('test.serie')::uuid;
  get diagnostics afetados = row_count;
  if afetados <> 0 then raise exception 'Série alterada com agenda desativada.'; end if;
end $$;
reset role;
