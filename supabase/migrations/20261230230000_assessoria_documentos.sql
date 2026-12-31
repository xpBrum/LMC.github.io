create or replace function public.pode_acessar_documento_assessoria(p_nome text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  partes text[];
begin
  partes := regexp_match(p_nome,
    '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/doc_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{1,240})$');
  if partes is null then return false; end if;
  return public.modulo_assessoria_habilitado(partes[1]::uuid, 'documentos');
end;
$$;
revoke all on function public.pode_acessar_documento_assessoria(text) from public, anon;
grant execute on function public.pode_acessar_documento_assessoria(text) to authenticated;

create or replace function public.pode_inserir_documento_assessoria(p_nome text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not public.pode_acessar_documento_assessoria(p_nome) then return false; end if;
  perform 1 from public.tenants where id = split_part(p_nome, '/', 1)::uuid for key share;
  return found;
end;
$$;
revoke all on function public.pode_inserir_documento_assessoria(text) from public, anon;
grant execute on function public.pode_inserir_documento_assessoria(text) to authenticated;

create or replace function public.verificar_documentos_antes_excluir_tenant()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from storage.objects
    where bucket_id = 'assessoria-anexos' and starts_with(name, old.id::text || '/doc_')
  ) then raise exception 'Exclua os documentos antes de excluir a empresa.'; end if;
  return old;
end;
$$;
revoke all on function public.verificar_documentos_antes_excluir_tenant() from public, anon, authenticated;
drop trigger if exists assessoria_verificar_documentos on public.tenants;
create trigger assessoria_verificar_documentos before delete on public.tenants
for each row execute function public.verificar_documentos_antes_excluir_tenant();

drop policy if exists assessoria_documentos_select on storage.objects;
create policy assessoria_documentos_select on storage.objects for select to authenticated
using (bucket_id = 'assessoria-anexos' and public.pode_acessar_documento_assessoria(name));
drop policy if exists assessoria_documentos_insert on storage.objects;
create policy assessoria_documentos_insert on storage.objects for insert to authenticated
with check (bucket_id = 'assessoria-anexos' and public.pode_inserir_documento_assessoria(name));
drop policy if exists assessoria_documentos_delete on storage.objects;
create policy assessoria_documentos_delete on storage.objects for delete to authenticated
using (bucket_id = 'assessoria-anexos' and public.pode_acessar_documento_assessoria(name));
