-- Executar após os demais testes de assessoria, dentro de uma transação que será revertida.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  rotina uuid;
  alterados integer;
  bloqueado boolean := false;
begin
  insert into public.assessoria_rotinas (tenant_id, titulo, descricao, frequencia, proxima_em)
  values ('00000000-0000-4000-8000-000000000101', 'Rotina fictícia', 'Descrição', 'Mensal', '2026-07-01')
  returning id into rotina;
  update public.assessoria_rotinas set status = 'Pausada' where id = rotina and versao = 0;
  if (select versao from public.assessoria_rotinas where id = rotina) <> 1 then
    raise exception 'A versão da rotina não foi incrementada.';
  end if;
  update public.assessoria_rotinas set titulo = 'Alteração antiga' where id = rotina and versao = 0;
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Uma edição antiga substituiu a rotina.'; end if;
  begin
    update public.assessoria_rotinas set tenant_id = '00000000-0000-4000-8000-000000000102' where id = rotina;
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Uma rotina foi transferida para outro contratante.'; end if;
  begin
    insert into public.assessoria_rotinas (tenant_id, titulo, frequencia)
    values ('00000000-0000-4000-8000-000000000101', 'Inválida', 'Frequência inválida');
    raise exception 'Uma frequência inválida foi aceita.';
  exception when check_violation then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from public.assessoria_rotinas) then
    raise exception 'Rotina exposta a administrador não autorizado.';
  end if;
  begin
    insert into public.assessoria_rotinas (tenant_id, titulo)
    values ('00000000-0000-4000-8000-000000000101', 'Sem acesso');
    raise exception 'Administrador não autorizado criou uma rotina.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from public.assessoria_rotinas) then
    raise exception 'Rotina exposta a outro contratante.';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if (select count(*) from public.assessoria_rotinas) <> 1 then
    raise exception 'Superadmin não conseguiu consultar a rotina.';
  end if;
  update public.assessoria_config set modulos = '{"rotinas":false}'::jsonb
    where tenant_id = '00000000-0000-4000-8000-000000000101';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare alterados integer;
begin
  if exists (select 1 from public.assessoria_rotinas) then
    raise exception 'Rotina disponível com módulo desativado.';
  end if;
  update public.assessoria_rotinas set titulo = 'Indevida';
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Rotina alterada com módulo desativado.'; end if;
  delete from public.assessoria_rotinas;
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Rotina excluída com módulo desativado.'; end if;
  begin
    insert into public.assessoria_rotinas (tenant_id, titulo)
    values ('00000000-0000-4000-8000-000000000101', 'Indevida');
    raise exception 'Rotina criada com módulo desativado.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
update public.assessoria_config set modulos = '{}'::jsonb
where tenant_id = '00000000-0000-4000-8000-000000000101';
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
begin
  if not exists (select 1 from public.assessoria_rotinas where titulo = 'Rotina fictícia' and status = 'Pausada') then
    raise exception 'A rotina não reapareceu após a reativação.';
  end if;
  delete from public.assessoria_rotinas where titulo = 'Rotina fictícia';
  if not found then raise exception 'Não foi possível excluir a rotina reativada.'; end if;
end $$;
