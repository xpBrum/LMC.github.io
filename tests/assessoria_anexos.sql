-- Executar após assessoria.sql e as migrações, dentro de uma transação que será revertida.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  demanda bigint;
  objeto text;
  bloqueado boolean := false;
begin
  select id into demanda from public.assessoria_demandas where titulo = 'Demanda de teste';
  perform set_config('test.assessoria_demanda', demanda::text, true);
  objeto := '00000000-0000-4000-8000-000000000101/' || demanda
    || '_00000000-0000-4000-8000-000000000301_dGVzdGU';
  insert into storage.objects (bucket_id, name) values ('assessoria-anexos', objeto);
  if not exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name = objeto) then
    raise exception 'O administrador autorizado não conseguiu consultar o anexo.';
  end if;
  begin
    delete from public.assessoria_demandas where id = demanda;
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Demanda com anexo foi excluída.'; end if;
  if public.pode_acessar_anexo_assessoria('00000000-0000-4000-8000-000000000101/999999999_00000000-0000-4000-8000-000000000301_dGVzdGU')
    or public.pode_acessar_anexo_assessoria('caminho/inválido') then
    raise exception 'Um caminho inválido ou demanda inexistente foi aceito.';
  end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('assessoria-anexos', '00000000-0000-4000-8000-000000000102/' || demanda
      || '_00000000-0000-4000-8000-000000000301_dGVzdGU');
    raise exception 'Anexo foi inserido em outro contratante.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos') then
    raise exception 'Anexo exposto a administrador não autorizado.';
  end if;
  if public.pode_acessar_anexo_assessoria('00000000-0000-4000-8000-000000000101/'
    || current_setting('test.assessoria_demanda') || '_00000000-0000-4000-8000-000000000301_dGVzdGU') then
    raise exception 'Administrador não autorizado passou na verificação de exclusão.';
  end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('assessoria-anexos', '00000000-0000-4000-8000-000000000101/1_00000000-0000-4000-8000-000000000301_dGVzdGU');
    raise exception 'Administrador não autorizado conseguiu enviar anexo.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos') then
    raise exception 'Anexo exposto a outro contratante.';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if (select count(*) from storage.objects where bucket_id = 'assessoria-anexos') <> 1 then
    raise exception 'A superadmin não conseguiu acessar o anexo.';
  end if;
end $$;
