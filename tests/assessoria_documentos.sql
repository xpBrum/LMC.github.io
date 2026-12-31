-- Executar após assessoria.sql, dentro de uma transação que será revertida.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
declare
  objeto text := '00000000-0000-4000-8000-000000000101/doc_00000000-0000-4000-8000-000000000301_dGVzdGU';
begin
  insert into storage.objects (bucket_id, name) values ('assessoria-anexos', objeto);
  if not exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name = objeto) then
    raise exception 'Administrador autorizado não conseguiu consultar o documento.';
  end if;
  if public.pode_acessar_documento_assessoria('caminho/invalido') then
    raise exception 'Caminho inválido aceito.';
  end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('assessoria-anexos', '00000000-0000-4000-8000-000000000102/doc_00000000-0000-4000-8000-000000000301_dGVzdGU');
    raise exception 'Documento inserido em outro contratante.';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000202', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name like '%/doc_%') then
    raise exception 'Documento exposto a administrador não autorizado.';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000204', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name like '%/doc_%') then
    raise exception 'Documento exposto a outro contratante.';
  end if;
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000203', true);
do $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name like '%/doc_%') then
    raise exception 'Superadmin não conseguiu acessar o documento.';
  end if;
  update public.assessoria_config set modulos = '{"documentos":false}'::jsonb
    where tenant_id = '00000000-0000-4000-8000-000000000101';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000201', true);
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'assessoria-anexos' and name like '%/doc_%') then
    raise exception 'Documento disponível com módulo desativado.';
  end if;
  begin
    insert into storage.objects (bucket_id, name)
    values ('assessoria-anexos', '00000000-0000-4000-8000-000000000101/doc_00000000-0000-4000-8000-000000000302_dGVzdGU');
    raise exception 'Documento inserido com módulo desativado.';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
do $$
declare bloqueado boolean := false;
begin
  begin
    delete from public.tenants where id = '00000000-0000-4000-8000-000000000101';
  exception when raise_exception then bloqueado := true;
  end;
  if not bloqueado then raise exception 'Contratante com documento foi excluído.'; end if;
end $$;
