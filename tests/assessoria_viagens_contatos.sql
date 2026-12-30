-- Executar após assessoria.sql e as migrações, dentro de uma transação que será revertida.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  viagem uuid;
  contato uuid;
  alterados integer;
  bloqueado boolean := false;
begin
  insert into public.assessoria_viagens (tenant_id, titulo, destino, data_inicio, data_fim)
  values ('00000000-0000-4000-8000-000000000101', 'Viagem fictícia', 'Destino fictício', '2026-07-01', '2026-07-05')
  returning id into viagem;
  insert into public.assessoria_contatos (tenant_id, nome, email)
  values ('00000000-0000-4000-8000-000000000101', 'Contato fictício', 'teste@example.com')
  returning id into contato;
  update public.assessoria_viagens set status = 'Confirmada' where id = viagem and versao = 0;
  update public.assessoria_contatos set empresa = 'Empresa fictícia' where id = contato and versao = 0;
  if (select versao from public.assessoria_viagens where id = viagem) <> 1
    or (select versao from public.assessoria_contatos where id = contato) <> 1 then
    raise exception 'As versões dos cadastros não foram atualizadas.';
  end if;
  update public.assessoria_viagens set titulo = 'Alteração antiga' where id = viagem and versao = 0;
  get diagnostics alterados = row_count;
  if alterados <> 0 then raise exception 'Uma edição antiga substituiu a viagem.'; end if;
  begin
    update public.assessoria_contatos set tenant_id = '00000000-0000-4000-8000-000000000102' where id = contato;
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Um contato foi transferido para outro contratante.'; end if;
  begin
    insert into public.assessoria_viagens (tenant_id, titulo, data_inicio, data_fim)
    values ('00000000-0000-4000-8000-000000000101', 'Datas inválidas', '2026-07-05', '2026-07-01');
    raise exception 'Uma viagem com período inválido foi aceita.';
  exception when check_violation then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
declare removidos integer;
begin
  if exists (select 1 from public.assessoria_viagens) or exists (select 1 from public.assessoria_contatos) then
    raise exception 'Cadastros expostos a administrador não autorizado.';
  end if;
  delete from public.assessoria_contatos;
  get diagnostics removidos = row_count;
  if removidos <> 0 then raise exception 'Administrador não autorizado excluiu um contato.'; end if;
  begin
    insert into public.assessoria_viagens (tenant_id, titulo)
    values ('00000000-0000-4000-8000-000000000101', 'Sem acesso');
    raise exception 'Administrador não autorizado criou uma viagem.';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.assessoria_contatos (tenant_id, nome)
    values ('00000000-0000-4000-8000-000000000101', 'Sem acesso');
    raise exception 'Administrador não autorizado criou um contato.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from public.assessoria_viagens) or exists (select 1 from public.assessoria_contatos) then
    raise exception 'Cadastros expostos a outro contratante.';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if (select count(*) from public.assessoria_viagens) <> 1
    or (select count(*) from public.assessoria_contatos) <> 1 then
    raise exception 'A superadmin não conseguiu consultar os cadastros.';
  end if;
end $$;
