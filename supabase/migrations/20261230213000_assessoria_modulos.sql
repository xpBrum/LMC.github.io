create or replace function public.modulo_assessoria_habilitado(p_tenant uuid, p_modulo text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.pode_acessar_assessoria(p_tenant) and exists (
    select 1 from public.assessoria_config c
    where c.tenant_id = p_tenant and c.modalidade in ('assessoria', 'integrada')
      and (not (c.modulos ? p_modulo) or c.modulos -> p_modulo = 'true'::jsonb)
  );
$$;
revoke all on function public.modulo_assessoria_habilitado(uuid, text) from public, anon;
grant execute on function public.modulo_assessoria_habilitado(uuid, text) to authenticated;

drop policy if exists assessoria_access on public.assessoria_demandas;
drop policy if exists assessoria_demanda_read on public.assessoria_demandas;
drop policy if exists assessoria_demanda_write on public.assessoria_demandas;
create policy assessoria_demanda_read on public.assessoria_demandas for select to authenticated
using (public.pode_acessar_assessoria(tenant_id));
create policy assessoria_demanda_write on public.assessoria_demandas for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'demandas'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'demandas'));

drop policy if exists assessoria_access on public.assessoria_categorias;
drop policy if exists assessoria_categoria_read on public.assessoria_categorias;
drop policy if exists assessoria_categoria_write on public.assessoria_categorias;
create policy assessoria_categoria_read on public.assessoria_categorias for select to authenticated
using (public.pode_acessar_assessoria(tenant_id));
create policy assessoria_categoria_write on public.assessoria_categorias for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'categorias'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'categorias'));

do $$
declare item text[];
begin
  foreach item slice 1 in array array[
    ['assessoria_followups', 'followups'], ['assessoria_modelos', 'checklists'],
    ['assessoria_checklist', 'checklists'], ['assessoria_tempos', 'tempos'],
    ['assessoria_viagens', 'viagens'], ['assessoria_contatos', 'contatos']
  ] loop
    execute format('drop policy if exists assessoria_access on public.%I', item[1]);
    execute format('drop policy if exists assessoria_tempos_access on public.%I', item[1]);
    execute format('drop policy if exists assessoria_modulo_access on public.%I', item[1]);
    execute format('create policy assessoria_modulo_access on public.%I for all to authenticated using (public.modulo_assessoria_habilitado(tenant_id, %L)) with check (public.modulo_assessoria_habilitado(tenant_id, %L))', item[1], item[2], item[2]);
  end loop;
end $$;

drop policy if exists assessoria_historico_insert on public.assessoria_historico;
create policy assessoria_historico_insert on public.assessoria_historico for insert to authenticated
with check (public.modulo_assessoria_habilitado(tenant_id, 'demandas') and autor_id = (select auth.uid()));

create or replace function public.copiar_checklist_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if public.modulo_assessoria_habilitado(new.tenant_id, 'checklists') then
    insert into public.assessoria_checklist (tenant_id, demanda_id, descricao, posicao)
    select new.tenant_id, new.id, etapas.valor, etapas.ordem
    from public.assessoria_modelos m
    cross join lateral jsonb_array_elements_text(m.etapas) with ordinality as etapas(valor, ordem)
    where m.tenant_id = new.tenant_id and m.categoria = new.categoria and m.categoria <> '';
  end if;
  return new;
end;
$$;

create or replace function public.adicionar_etapa_assessoria(p_demanda bigint, p_descricao text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_posicao integer;
  v_id uuid;
begin
  select tenant_id into v_tenant from public.assessoria_demandas where id = p_demanda for update;
  if not found or not public.modulo_assessoria_habilitado(v_tenant, 'checklists') then
    raise exception 'Demanda não encontrada ou módulo de checklists desativado.';
  end if;
  if char_length(btrim(p_descricao)) not between 1 and 500 then
    raise exception 'Informe uma etapa de até 500 caracteres.';
  end if;
  select coalesce(max(posicao), 0) + 1 into v_posicao from public.assessoria_checklist
    where tenant_id = v_tenant and demanda_id = p_demanda;
  insert into public.assessoria_checklist (tenant_id, demanda_id, descricao, posicao)
    values (v_tenant, p_demanda, btrim(p_descricao), v_posicao) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.renomear_categoria_assessoria(p_id uuid, p_nome text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_nome text;
begin
  select tenant_id, nome into v_tenant, v_nome
  from public.assessoria_categorias where id = p_id for update;
  if not found or not public.modulo_assessoria_habilitado(v_tenant, 'categorias') then
    raise exception 'Categoria não encontrada ou módulo desativado.';
  end if;
  if char_length(btrim(p_nome)) not between 1 and 120 then
    raise exception 'Informe um nome válido para a categoria.';
  end if;
  if not public.modulo_assessoria_habilitado(v_tenant, 'demandas') and exists (
    select 1 from public.assessoria_demandas where tenant_id = v_tenant and categoria = v_nome
  ) then raise exception 'Ative a Central de Demandas antes de renomear uma categoria utilizada.'; end if;
  update public.assessoria_categorias set nome = btrim(p_nome) where id = p_id;
  update public.assessoria_modelos set categoria = btrim(p_nome)
    where tenant_id = v_tenant and categoria = v_nome;
  update public.assessoria_demandas set categoria = btrim(p_nome)
    where tenant_id = v_tenant and categoria = v_nome;
end;
$$;

create or replace function public.pode_alterar_anexo_assessoria(p_nome text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.pode_acessar_anexo_assessoria(p_nome) then return false; end if;
  return public.modulo_assessoria_habilitado(split_part(p_nome, '/', 1)::uuid, 'demandas');
end;
$$;
revoke all on function public.pode_alterar_anexo_assessoria(text) from public, anon;
grant execute on function public.pode_alterar_anexo_assessoria(text) to authenticated;
drop policy if exists assessoria_anexos_insert on storage.objects;
create policy assessoria_anexos_insert on storage.objects for insert to authenticated
with check (bucket_id = 'assessoria-anexos' and public.pode_alterar_anexo_assessoria(name)
  and public.pode_inserir_anexo_assessoria(name));
drop policy if exists assessoria_anexos_delete on storage.objects;
create policy assessoria_anexos_delete on storage.objects for delete to authenticated
using (bucket_id = 'assessoria-anexos' and public.pode_alterar_anexo_assessoria(name));
