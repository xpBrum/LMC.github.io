-- Executar após assessoria.sql e as migrações, dentro de uma transação que será revertida.
reset role;
create function pg_temp.falhar_tempo_teste()
returns trigger language plpgsql as $$
begin
  if new.minutos = 123 then raise exception 'Falha simulada no registro de tempo.'; end if;
  return new;
end;
$$;
create trigger teste_falhar_tempo before insert on public.assessoria_tempos
for each row execute function pg_temp.falhar_tempo_teste();
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  demanda bigint;
  outra bigint;
  registro uuid;
  bloqueado boolean := false;
  dados jsonb;
begin
  select id into demanda from public.assessoria_demandas where titulo = 'Demanda de teste';
  select id into outra from public.assessoria_demandas where titulo = 'Outra demanda';
  dados := jsonb_build_object('tenant_id', '00000000-0000-4000-8000-000000000101',
    'titulo', 'Demanda com tempo inicial', 'recebido_em', '2026-06-01T12:00:00Z',
    'solicitante', '', 'area', '', 'canal', '', 'categoria', '', 'descricao', '',
    'prioridade', 'Normal', 'status', 'Recebida', 'proxima_acao', '', 'observacoes', '');
  begin
    perform public.criar_demanda_assessoria_com_tempo(dados, '2026-06-01', 0);
    raise exception 'Tempo inicial zero foi aceito.';
  exception when raise_exception then
    if sqlerrm = 'Tempo inicial zero foi aceito.' then raise; end if;
  end;
  if exists (select 1 from public.assessoria_demandas where titulo = 'Demanda com tempo inicial') then
    raise exception 'A demanda foi criada apesar do tempo inválido.';
  end if;
  bloqueado := false;
  begin
    perform public.criar_demanda_assessoria_com_tempo(dados, '2026-06-01', 123);
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado or exists (select 1 from public.assessoria_demandas where titulo = 'Demanda com tempo inicial') then
    raise exception 'A falha no lançamento deixou uma demanda incompleta.';
  end if;
  bloqueado := false;
  outra := public.criar_demanda_assessoria_com_tempo(dados, '2026-06-01', 25);
  if not exists (select 1 from public.assessoria_tempos where demanda_id = outra and minutos = 25) then
    raise exception 'O tempo inicial não foi criado com a demanda.';
  end if;
  delete from public.assessoria_demandas where id = outra;
  select id into outra from public.assessoria_demandas where titulo = 'Outra demanda';
  insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos, descricao)
  values ('00000000-0000-4000-8000-000000000101', demanda, '2026-06-01', 75, 'Reunião')
  returning id into registro;
  update public.assessoria_tempos set minutos = 90 where id = registro;
  if (select versao from public.assessoria_tempos where id = registro) <> 1 then
    raise exception 'A versão do tempo não foi atualizada.';
  end if;
  begin
    update public.assessoria_tempos set demanda_id = outra where id = registro;
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Um registro foi transferido para outra demanda.'; end if;
  begin
    insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos)
    values ('00000000-0000-4000-8000-000000000101', demanda, '2026-06-01', 0);
    raise exception 'Tempo zero foi aceito.';
  exception when check_violation then null;
  end;
  delete from public.assessoria_tempos where id = registro;
  if (select count(*) from public.assessoria_historico where demanda_id = demanda and tipo = 'Tempo dedicado') <> 3 then
    raise exception 'O histórico não registrou criação, edição e exclusão do tempo.';
  end if;
  if not exists (
    select 1 from public.assessoria_historico where demanda_id = demanda and tipo = 'Tempo dedicado'
      and descricao = 'Excluído' and detalhes -> 'antes' ->> 'minutos' = '90'
  ) then raise exception 'O histórico não preservou o tempo excluído.'; end if;

  insert into public.assessoria_demandas (tenant_id, titulo)
  values ('00000000-0000-4000-8000-000000000101', 'Demanda temporária') returning id into outra;
  insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos)
  values ('00000000-0000-4000-8000-000000000101', outra, '2026-06-01', 5);
  delete from public.assessoria_demandas where id = outra;
  if exists (select 1 from public.assessoria_tempos where demanda_id = outra) then
    raise exception 'O tempo não foi removido com a demanda.';
  end if;
  insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos)
  values ('00000000-0000-4000-8000-000000000101', demanda, '2026-06-01', 10);
  perform set_config('test.demanda_tempos', demanda::text, true);
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from public.assessoria_tempos) then raise exception 'Tempo exposto a administrador não autorizado.'; end if;
  begin
    insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos)
    values ('00000000-0000-4000-8000-000000000101', current_setting('test.demanda_tempos')::bigint, '2026-06-01', 10);
    raise exception 'Administrador não autorizado registrou tempo.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.criar_demanda_assessoria_com_tempo(
      jsonb_build_object('tenant_id', '00000000-0000-4000-8000-000000000101',
        'titulo', 'Não autorizada', 'recebido_em', '2026-06-01T12:00:00Z',
        'solicitante', '', 'area', '', 'canal', '', 'categoria', '', 'descricao', '',
        'prioridade', 'Normal', 'status', 'Recebida', 'proxima_acao', '', 'observacoes', ''),
      '2026-06-01', 10);
    raise exception 'Administrador não autorizado criou demanda com tempo.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from public.assessoria_tempos) then raise exception 'Tempo exposto a outro contratante.'; end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if (select count(*) from public.assessoria_tempos) <> 1 then raise exception 'A superadmin não conseguiu consultar o tempo.'; end if;
end $$;
