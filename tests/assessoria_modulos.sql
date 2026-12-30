-- Executar após os demais testes de assessoria, dentro de uma transação que será revertida.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if not public.modulo_assessoria_habilitado('00000000-0000-4000-8000-000000000101', 'demandas') then
    raise exception 'Configurações antigas devem manter os módulos habilitados.';
  end if;
  update public.assessoria_config set modulos = '{"demandas":false}'::jsonb
    where tenant_id = '00000000-0000-4000-8000-000000000101';
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
select set_config('storage.allow_delete_query', 'true', true);
do $$
declare
  demanda bigint;
  categoria uuid;
  afetados integer;
  objeto text;
  bloqueado boolean := false;
begin
  select id into demanda from public.assessoria_demandas where titulo = 'Demanda de teste';
  select id into categoria from public.assessoria_categorias where nome = 'Hospedagem alterada';
  if demanda is null then raise exception 'A demanda vinculada deixou de ser consultável.'; end if;
  update public.assessoria_demandas set titulo = 'Alteração indevida' where id = demanda;
  get diagnostics afetados = row_count;
  if afetados <> 0 then raise exception 'A demanda desativada foi alterada.'; end if;
  begin
    insert into public.assessoria_demandas (tenant_id, titulo)
    values ('00000000-0000-4000-8000-000000000101', 'Indevida');
    raise exception 'Demanda criada com módulo desativado.';
  exception when insufficient_privilege then null;
  end;
  insert into public.assessoria_followups (tenant_id, demanda_id, proximo_em)
    values ('00000000-0000-4000-8000-000000000101', demanda, current_date);
  perform public.adicionar_etapa_assessoria(demanda, 'Etapa com demanda somente leitura');
  if not exists (select 1 from public.assessoria_checklist
      where demanda_id = demanda and descricao = 'Etapa com demanda somente leitura') then
    raise exception 'Checklist habilitado não funcionou com demanda somente leitura.';
  end if;
  if not exists (select 1 from public.assessoria_historico where demanda_id = demanda and tipo = 'Follow-up') then
    raise exception 'O follow-up não registrou histórico.';
  end if;
  begin
    insert into public.assessoria_historico (tenant_id, demanda_id, descricao)
    values ('00000000-0000-4000-8000-000000000101', demanda, 'Indevido');
    raise exception 'Histórico manual aceito com demanda desativada.';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.renomear_categoria_assessoria(categoria, 'Não renomear');
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Categoria de demanda somente leitura foi renomeada.'; end if;
  objeto := '00000000-0000-4000-8000-000000000101/' || demanda
    || '_00000000-0000-4000-8000-000000000301_dGVzdGU';
  if not public.pode_acessar_anexo_assessoria(objeto) or public.pode_alterar_anexo_assessoria(objeto) then
    raise exception 'Leitura ou bloqueio de alteração do anexo está incorreto.';
  end if;
  delete from storage.objects where bucket_id = 'assessoria-anexos' and name = objeto;
  get diagnostics afetados = row_count;
  if afetados <> 0 then raise exception 'Anexo excluído com demanda desativada.'; end if;
  begin
    insert into storage.objects (bucket_id, name) values ('assessoria-anexos',
      '00000000-0000-4000-8000-000000000101/' || demanda
      || '_00000000-0000-4000-8000-000000000302_dGVzdGU');
    raise exception 'Anexo criado com demanda desativada.';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
update public.assessoria_config set modulos = '{"checklists":false,"followups":false}'::jsonb
where tenant_id = '00000000-0000-4000-8000-000000000101';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  demanda bigint;
  categoria uuid;
  bloqueado boolean := false;
begin
  if exists (select 1 from public.assessoria_followups) then
    raise exception 'Follow-ups desativados continuam disponíveis.';
  end if;
  insert into public.assessoria_demandas (tenant_id, titulo, categoria)
  values ('00000000-0000-4000-8000-000000000101', 'Sem checklist automático', 'Hospedagem alterada')
  returning id into demanda;
  begin
    perform public.adicionar_etapa_assessoria(demanda, 'Indevida');
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Checklist desativado aceitou nova etapa.'; end if;
  begin
    insert into public.assessoria_followups (tenant_id, demanda_id, proximo_em)
    values ('00000000-0000-4000-8000-000000000101', demanda, current_date);
    raise exception 'Follow-up criado com módulo desativado.';
  exception when insufficient_privilege then null;
  end;
  select id into categoria from public.assessoria_categorias where nome = 'Hospedagem alterada';
  perform public.renomear_categoria_assessoria(categoria, 'Hospedagem reativada');
  if (select d.categoria from public.assessoria_demandas d where d.id = demanda) <> 'Hospedagem reativada' then
    raise exception 'Renomeação não atualizou a demanda com checklists desativados.';
  end if;
end $$;
reset role;
do $$
begin
  if exists (select 1 from public.assessoria_checklist c join public.assessoria_demandas d on d.id = c.demanda_id
    where d.titulo = 'Sem checklist automático') then
    raise exception 'Checklist foi copiado enquanto desativado.';
  end if;
  if not exists (select 1 from public.assessoria_modelos where nome = 'Modelo' and categoria = 'Hospedagem reativada') then
    raise exception 'Renomeação não preservou a referência do modelo desativado.';
  end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
update public.assessoria_config set modulos = '{}'::jsonb
where tenant_id = '00000000-0000-4000-8000-000000000101';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
begin
  if not exists (select 1 from public.assessoria_followups) then
    raise exception 'Reativação não recuperou os follow-ups.';
  end if;
  update public.assessoria_demandas set titulo = 'Demanda reativada' where titulo = 'Demanda de teste';
  if not found then raise exception 'Reativação não permitiu editar a demanda.'; end if;
end $$;
