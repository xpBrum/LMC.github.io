create table if not exists public.assessoria_tempos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  demanda_id bigint not null,
  data date not null,
  minutos integer not null check (minutos > 0),
  descricao text not null default '',
  versao integer not null default 0,
  foreign key (tenant_id, demanda_id) references public.assessoria_demandas(tenant_id, id) on delete cascade
);
create index if not exists assessoria_tempos_tenant_data on public.assessoria_tempos(tenant_id, data, id);

alter table public.assessoria_tempos enable row level security;
revoke all on public.assessoria_tempos from public, anon, authenticated;
grant select, insert, update, delete on public.assessoria_tempos to authenticated;
drop policy if exists assessoria_tempos_access on public.assessoria_tempos;
create policy assessoria_tempos_access on public.assessoria_tempos for all to authenticated
using (public.pode_acessar_assessoria(tenant_id))
with check (public.pode_acessar_assessoria(tenant_id));

create or replace function public.atualizar_tempo_assessoria()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.id <> old.id or new.tenant_id <> old.tenant_id or new.demanda_id <> old.demanda_id then
    raise exception 'O registro de tempo não pode ser transferido para outra demanda.';
  end if;
  new.versao := old.versao + 1;
  return new;
end;
$$;
revoke all on function public.atualizar_tempo_assessoria() from public, anon, authenticated;
drop trigger if exists assessoria_tempo_versao on public.assessoria_tempos;
create trigger assessoria_tempo_versao before update on public.assessoria_tempos
for each row execute function public.atualizar_tempo_assessoria();

create or replace function public.registrar_tempo_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_demanda bigint;
begin
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id;
    v_demanda := old.demanda_id;
  else
    v_tenant := new.tenant_id;
    v_demanda := new.demanda_id;
  end if;
  if exists (select 1 from public.assessoria_demandas where tenant_id = v_tenant and id = v_demanda) then
    insert into public.assessoria_historico (tenant_id, demanda_id, autor_id, tipo, descricao, detalhes)
    values (v_tenant, v_demanda, auth.uid(), 'Tempo dedicado',
      case tg_op when 'INSERT' then 'Registrado' when 'UPDATE' then 'Alterado' else 'Excluído' end,
      jsonb_build_object('antes', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
                         'depois', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end));
  end if;
  return null;
end;
$$;
revoke all on function public.registrar_tempo_assessoria() from public, anon, authenticated;
drop trigger if exists assessoria_tempo_historico on public.assessoria_tempos;
create trigger assessoria_tempo_historico after insert or update or delete on public.assessoria_tempos
for each row execute function public.registrar_tempo_assessoria();

create or replace function public.criar_demanda_assessoria_com_tempo(p_dados jsonb, p_data date, p_minutos integer)
returns bigint language plpgsql security invoker set search_path = ''
as $$
declare
  v_demanda bigint;
begin
  if jsonb_typeof(p_dados) is distinct from 'object' or p_data is null or p_minutos is null or p_minutos <= 0 then
    raise exception 'Informe os dados da demanda e um tempo válido.';
  end if;
  insert into public.assessoria_demandas
    (tenant_id, titulo, recebido_em, solicitante, area, canal, categoria, descricao,
     prioridade, prazo, execucao_em, inicio, termino, status, proxima_acao, observacoes, concluido_em)
  select d.tenant_id, d.titulo, d.recebido_em, d.solicitante, d.area, d.canal, d.categoria, d.descricao,
     d.prioridade, d.prazo, d.execucao_em, d.inicio, d.termino, d.status, d.proxima_acao, d.observacoes, d.concluido_em
  from jsonb_populate_record(null::public.assessoria_demandas, p_dados) d
  returning id into v_demanda;
  insert into public.assessoria_tempos (tenant_id, demanda_id, data, minutos)
  values ((p_dados ->> 'tenant_id')::uuid, v_demanda, p_data, p_minutos);
  return v_demanda;
end;
$$;
revoke all on function public.criar_demanda_assessoria_com_tempo(jsonb, date, integer) from public, anon;
grant execute on function public.criar_demanda_assessoria_com_tempo(jsonb, date, integer) to authenticated;
