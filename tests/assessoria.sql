-- Executar somente dentro de uma transação que será revertida.
insert into public.tenants (id, name) values
  ('00000000-0000-4000-8000-000000000101', 'Teste assessoria A'),
  ('00000000-0000-4000-8000-000000000102', 'Teste assessoria B');
insert into auth.users (id) values
  ('00000000-0000-4000-8000-000000000201'),
  ('00000000-0000-4000-8000-000000000202'),
  ('00000000-0000-4000-8000-000000000203'),
  ('00000000-0000-4000-8000-000000000204');
update public.profiles set role = 'admin', tenant_id = '00000000-0000-4000-8000-000000000101'
where id in ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000202');
update public.profiles set role = 'superadmin', tenant_id = null
where id = '00000000-0000-4000-8000-000000000203';
update public.profiles set role = 'admin', tenant_id = '00000000-0000-4000-8000-000000000102'
where id = '00000000-0000-4000-8000-000000000204';
insert into public.assessoria_acessos (tenant_id, user_id)
values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000201');
insert into public.assessoria_config (tenant_id, modalidade)
values ('00000000-0000-4000-8000-000000000101', 'assessoria');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare demanda bigint;
  outra bigint;
  v_categoria uuid;
  etapa uuid;
  bloqueado boolean := false;
begin
  if not public.pode_acessar_assessoria('00000000-0000-4000-8000-000000000101') then
    raise exception 'O administrador autorizado não recebeu acesso.';
  end if;
  if public.pode_acessar_assessoria('00000000-0000-4000-8000-000000000102') then
    raise exception 'O acesso ultrapassou o limite do contratante.';
  end if;
  begin
    perform public.salvar_config_assessoria('00000000-0000-4000-8000-000000000101',
      'integrada', '#79658f', '{}'::jsonb, array[]::uuid[], array[]::uuid[]);
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Administrador conseguiu alterar a configuração.'; end if;
  select id into v_categoria from public.assessoria_categorias where nome = 'Hospedagem';
  if v_categoria is null then raise exception 'As categorias iniciais não foram criadas.'; end if;
  insert into public.assessoria_modelos (tenant_id, nome, categoria, etapas)
  values ('00000000-0000-4000-8000-000000000101', 'Modelo', 'Hospedagem', jsonb_build_array('Primeira', 'Segunda'));
  insert into public.assessoria_demandas (tenant_id, titulo, categoria)
  values ('00000000-0000-4000-8000-000000000101', 'Demanda de teste', 'Hospedagem') returning id into demanda;
  insert into public.assessoria_demandas (tenant_id, titulo, categoria)
  values ('00000000-0000-4000-8000-000000000101', 'Outra demanda', 'Hospedagem') returning id into outra;
  update public.assessoria_checklist set concluido = true
    where demanda_id = demanda and descricao = 'Primeira';
  select id into etapa from public.assessoria_checklist where demanda_id = demanda and descricao = 'Segunda';
  perform public.mover_etapa_assessoria(etapa, -1);
  if (select descricao from public.assessoria_checklist where demanda_id = demanda order by posicao limit 1) <> 'Segunda' then
    raise exception 'A ordem do checklist não foi atualizada.';
  end if;
  perform public.adicionar_etapa_assessoria(demanda, 'Terceira');
  if (select descricao from public.assessoria_checklist where demanda_id = demanda order by posicao desc limit 1) <> 'Terceira' then
    raise exception 'A nova etapa não foi adicionada ao fim.';
  end if;
  if (select count(*) from public.assessoria_checklist where demanda_id = outra and not concluido) <> 2 then
    raise exception 'Os checklists das demandas não são independentes.';
  end if;
  update public.assessoria_demandas set status = 'Em andamento' where id = demanda;
  if (select versao from public.assessoria_demandas where id = demanda) <> 1 then
    raise exception 'A versão da demanda não foi atualizada.';
  end if;
  insert into public.assessoria_followups (tenant_id, demanda_id, proximo_em)
  values ('00000000-0000-4000-8000-000000000101', demanda, current_date);
  if (select count(*) from public.assessoria_historico where demanda_id = demanda) <> 3 then
    raise exception 'O histórico não registrou a criação e as alterações.';
  end if;
  perform public.renomear_categoria_assessoria(v_categoria, 'Hospedagem alterada');
  if (select categoria from public.assessoria_demandas where id = demanda) <> 'Hospedagem alterada'
    or (select categoria from public.assessoria_modelos where nome = 'Modelo') <> 'Hospedagem alterada' then
    raise exception 'A alteração da categoria não foi propagada.';
  end if;
  begin
    insert into public.assessoria_acessos (tenant_id, user_id)
    values ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000202');
    raise exception 'Um administrador conseguiu conceder acesso.';
  exception when insufficient_privilege then
    null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
declare bloqueado boolean := false;
begin
  begin
    perform public.salvar_config_assessoria('00000000-0000-4000-8000-000000000101',
      'integrada', '#79658f', '{}'::jsonb, array['00000000-0000-4000-8000-000000000204'::uuid], array[]::uuid[]);
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Administrador de outro contratante recebeu acesso.'; end if;
  if (select modalidade from public.assessoria_config
      where tenant_id = '00000000-0000-4000-8000-000000000101') <> 'assessoria' then
    raise exception 'A configuração foi parcialmente alterada após falha.';
  end if;
  perform public.salvar_config_assessoria('00000000-0000-4000-8000-000000000101',
    'integrada', '#79658f', '{}'::jsonb, array['00000000-0000-4000-8000-000000000201'::uuid], array[]::uuid[]);
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if public.pode_acessar_assessoria('00000000-0000-4000-8000-000000000101') then
    raise exception 'O administrador não autorizado recebeu acesso.';
  end if;
  if exists (select 1 from public.assessoria_demandas) then
    raise exception 'Dados de assessoria foram expostos sem autorização.';
  end if;
end $$;
