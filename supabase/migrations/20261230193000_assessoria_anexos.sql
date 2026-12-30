insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'assessoria-anexos', 'assessoria-anexos', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
    'text/plain', 'text/csv', 'application/msword', 'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.pode_acessar_anexo_assessoria(p_nome text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  partes text[];
begin
  partes := regexp_match(p_nome,
    '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([1-9][0-9]{0,17})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{1,240})$');
  if partes is null then return false; end if;
  return public.pode_acessar_assessoria(partes[1]::uuid) and exists (
    select 1 from public.assessoria_demandas d
    where d.tenant_id = partes[1]::uuid and d.id = partes[2]::bigint
  );
end;
$$;
revoke all on function public.pode_acessar_anexo_assessoria(text) from public, anon;
grant execute on function public.pode_acessar_anexo_assessoria(text) to authenticated;

create or replace function public.pode_inserir_anexo_assessoria(p_nome text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not public.pode_acessar_anexo_assessoria(p_nome) then return false; end if;
  perform 1 from public.assessoria_demandas d
    where d.tenant_id = split_part(p_nome, '/', 1)::uuid
      and d.id = split_part(split_part(p_nome, '/', 2), '_', 1)::bigint
    for key share;
  return found;
end;
$$;
revoke all on function public.pode_inserir_anexo_assessoria(text) from public, anon;
grant execute on function public.pode_inserir_anexo_assessoria(text) to authenticated;

create or replace function public.verificar_anexos_antes_excluir_demanda()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1 from storage.objects
    where bucket_id = 'assessoria-anexos' and starts_with(name, old.tenant_id::text || '/' || old.id::text || '_')
  ) then raise exception 'Exclua os anexos antes de excluir a demanda.'; end if;
  return old;
end;
$$;
revoke all on function public.verificar_anexos_antes_excluir_demanda() from public, anon, authenticated;
drop trigger if exists assessoria_verificar_anexos on public.assessoria_demandas;
create trigger assessoria_verificar_anexos before delete on public.assessoria_demandas
for each row execute function public.verificar_anexos_antes_excluir_demanda();

drop policy if exists assessoria_anexos_select on storage.objects;
create policy assessoria_anexos_select on storage.objects for select to authenticated
using (bucket_id = 'assessoria-anexos' and public.pode_acessar_anexo_assessoria(name));
drop policy if exists assessoria_anexos_insert on storage.objects;
create policy assessoria_anexos_insert on storage.objects for insert to authenticated
with check (bucket_id = 'assessoria-anexos' and public.pode_inserir_anexo_assessoria(name));
drop policy if exists assessoria_anexos_delete on storage.objects;
create policy assessoria_anexos_delete on storage.objects for delete to authenticated
using (bucket_id = 'assessoria-anexos' and public.pode_acessar_anexo_assessoria(name));
