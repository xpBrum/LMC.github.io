-- Executar após os demais testes de assessoria, dentro de uma transação que será revertida.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  secao uuid;
  alterados integer;
  bloqueado boolean := false;
begin
  insert into public.assessoria_manual (tenant_id, titulo, conteudo)
  values ('00000000-0000-4000-8000-000000000101', 'Seção fictícia', repeat('a', 20000))
  returning id into secao;
  update public.assessoria_manual set conteudo = 'Atualizado' where id = secao and versao = 0;
  if (select versao from public.assessoria_manual where id = secao) <> 1 then
    raise exception 'A versão da seção não foi incrementada.';
  end if;
  update public.assessoria_manual set conteudo = 'Alteração antiga' where id = secao and versao = 0;
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Uma edição antiga substituiu a seção.'; end if;
  begin
    update public.assessoria_manual set tenant_id = '00000000-0000-4000-8000-000000000102' where id = secao;
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Uma seção foi transferida para outro contratante.'; end if;
  begin
    insert into public.assessoria_manual (tenant_id, titulo, conteudo)
    values ('00000000-0000-4000-8000-000000000101', 'Vazia', ' ');
    raise exception 'Conteúdo vazio foi aceito.';
  exception when check_violation then null;
  end;
  begin
    insert into public.assessoria_manual (tenant_id, titulo, conteudo)
    values ('00000000-0000-4000-8000-000000000101', 'Grande', repeat('a', 20001));
    raise exception 'Conteúdo acima do limite foi aceito.';
  exception when check_violation then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from public.assessoria_manual) then
    raise exception 'Manual exposto a administrador não autorizado.';
  end if;
  begin
    insert into public.assessoria_manual (tenant_id, titulo, conteudo)
    values ('00000000-0000-4000-8000-000000000101', 'Sem acesso', 'Indevido');
    raise exception 'Administrador não autorizado criou seção.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from public.assessoria_manual) then
    raise exception 'Manual exposto a outro contratante.';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if (select count(*) from public.assessoria_manual) <> 1 then
    raise exception 'Superadmin não conseguiu consultar o manual.';
  end if;
  update public.assessoria_config set modulos = '{"manual":false}'::jsonb
    where tenant_id = '00000000-0000-4000-8000-000000000101';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare alterados integer;
begin
  if exists (select 1 from public.assessoria_manual) then
    raise exception 'Manual disponível com módulo desativado.';
  end if;
  update public.assessoria_manual set conteudo = 'Indevido';
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Manual alterado com módulo desativado.'; end if;
  delete from public.assessoria_manual;
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Manual excluído com módulo desativado.'; end if;
  begin
    insert into public.assessoria_manual (tenant_id, titulo, conteudo)
    values ('00000000-0000-4000-8000-000000000101', 'Indevido', 'Indevido');
    raise exception 'Seção criada com módulo desativado.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
update public.assessoria_config set modulos = '{}'::jsonb
where tenant_id = '00000000-0000-4000-8000-000000000101';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
begin
  if not exists (select 1 from public.assessoria_manual where titulo = 'Seção fictícia' and conteudo = 'Atualizado') then
    raise exception 'Seção não reapareceu após a reativação.';
  end if;
  delete from public.assessoria_manual where titulo = 'Seção fictícia';
  if not found then raise exception 'Não foi possível excluir a seção reativada.'; end if;
end $$;
