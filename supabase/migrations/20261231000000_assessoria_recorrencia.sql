create table public.assessoria_series (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  demanda_id bigint not null,
  frequencia text not null check (frequencia in ('Diária', 'Semanal', 'Mensal')),
  inicio_em date not null,
  fim_em date check (fim_em is null or fim_em >= inicio_em),
  inicio time,
  termino time,
  versao integer not null default 0,
  unique (tenant_id, demanda_id),
  unique (tenant_id, id),
  foreign key (tenant_id, demanda_id) references public.assessoria_demandas(tenant_id, id) on delete cascade,
  check ((inicio is null and termino is null) or (inicio is not null and termino is not null and inicio < termino))
);

create table public.assessoria_ocorrencias (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  serie_id uuid not null,
  original_em date not null,
  data date not null,
  inicio time,
  termino time,
  cancelada boolean not null default false,
  versao integer not null default 0,
  unique (tenant_id, serie_id, original_em),
  foreign key (tenant_id, serie_id) references public.assessoria_series(tenant_id, id) on delete cascade,
  check ((inicio is null and termino is null) or (inicio is not null and termino is not null and inicio < termino))
);
create index assessoria_ocorrencias_data on public.assessoria_ocorrencias(tenant_id, data);

alter table public.assessoria_series enable row level security;
alter table public.assessoria_ocorrencias enable row level security;
revoke all on public.assessoria_series, public.assessoria_ocorrencias from public, anon, authenticated;
grant select, insert, update, delete on public.assessoria_series, public.assessoria_ocorrencias to authenticated;

create policy assessoria_series_read on public.assessoria_series for select to authenticated
using (public.pode_acessar_assessoria(tenant_id));
create policy assessoria_series_write on public.assessoria_series for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'agenda') and public.modulo_assessoria_habilitado(tenant_id, 'demandas'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'agenda') and public.modulo_assessoria_habilitado(tenant_id, 'demandas'));
create policy assessoria_ocorrencias_read on public.assessoria_ocorrencias for select to authenticated
using (public.pode_acessar_assessoria(tenant_id));
create policy assessoria_ocorrencias_write on public.assessoria_ocorrencias for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'agenda') and public.modulo_assessoria_habilitado(tenant_id, 'demandas'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'agenda') and public.modulo_assessoria_habilitado(tenant_id, 'demandas'));

create trigger assessoria_series_versao before update on public.assessoria_series
for each row execute function public.atualizar_versao_followup();
create trigger assessoria_ocorrencias_versao before update on public.assessoria_ocorrencias
for each row execute function public.atualizar_versao_followup();

create function public.validar_serie_assessoria()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.tenant_id, new.demanda_id) is distinct from (old.tenant_id, old.demanda_id) then
    raise exception 'A demanda vinculada à série não pode ser alterada.';
  end if;
  return new;
end;
$$;
revoke all on function public.validar_serie_assessoria() from public, anon, authenticated;
create trigger assessoria_serie_valida before update on public.assessoria_series
for each row execute function public.validar_serie_assessoria();

create function public.registrar_recorrencia_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_demanda bigint;
  v_serie uuid;
begin
  v_tenant := case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end;
  if tg_table_name = 'assessoria_series' then
    v_demanda := case when tg_op = 'DELETE' then old.demanda_id else new.demanda_id end;
  else
    v_serie := case when tg_op = 'DELETE' then old.serie_id else new.serie_id end;
    select demanda_id into v_demanda from public.assessoria_series where tenant_id = v_tenant and id = v_serie;
  end if;
  if exists (select 1 from public.assessoria_demandas where tenant_id = v_tenant and id = v_demanda) then
    insert into public.assessoria_historico (tenant_id, demanda_id, autor_id, tipo, descricao, detalhes)
    values (v_tenant, v_demanda, auth.uid(),
      case when tg_table_name = 'assessoria_series' then 'Série recorrente' else 'Ocorrência' end,
      case when tg_op = 'INSERT' then 'Criada' when tg_op = 'UPDATE' then 'Alterada' else 'Excluída' end,
      jsonb_build_object('antes', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
        'depois', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end));
  end if;
  return null;
end;
$$;
revoke all on function public.registrar_recorrencia_assessoria() from public, anon, authenticated;
create trigger assessoria_series_historico after insert or update or delete on public.assessoria_series
for each row execute function public.registrar_recorrencia_assessoria();
create trigger assessoria_ocorrencias_historico after insert or update or delete on public.assessoria_ocorrencias
for each row execute function public.registrar_recorrencia_assessoria();

create function public.assessoria_data_ocorre(p_inicio date, p_fim date, p_frequencia text, p_data date)
returns boolean language sql immutable set search_path = ''
as $$
  select p_data >= p_inicio and (p_fim is null or p_data <= p_fim)
    and case p_frequencia
      when 'Diária' then true
      when 'Semanal' then (p_data - p_inicio) % 7 = 0
      when 'Mensal' then extract(day from p_data) = extract(day from p_inicio)
      else false
    end;
$$;
revoke all on function public.assessoria_data_ocorre(date, date, text, date) from public, anon, authenticated;

create function public.validar_ocorrencia_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare s public.assessoria_series%rowtype;
begin
  select * into s from public.assessoria_series where tenant_id = new.tenant_id and id = new.serie_id for share;
  if not found or not public.assessoria_data_ocorre(s.inicio_em, s.fim_em, s.frequencia, new.original_em) then
    raise exception 'A data original não pertence à série atual.';
  end if;
  if tg_op = 'UPDATE' and (new.tenant_id, new.serie_id, new.original_em)
    is distinct from (old.tenant_id, old.serie_id, old.original_em) then
    raise exception 'A identidade da ocorrência não pode ser alterada.';
  end if;
  return new;
end;
$$;
revoke all on function public.validar_ocorrencia_assessoria() from public, anon, authenticated;
create trigger assessoria_ocorrencia_valida before insert or update on public.assessoria_ocorrencias
for each row execute function public.validar_ocorrencia_assessoria();

create or replace function public.push_atividades_assessoria()
returns table (tenant_id uuid, job_key text, starts_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with datas as (
    select generate_series((now() at time zone 'America/Sao_Paulo')::date,
      ((now() + interval '30 minutes') at time zone 'America/Sao_Paulo')::date, interval '1 day')::date as dia
  ), recorrentes as (
    select s.tenant_id, s.id, dia.dia as original_em, dia.dia as data, s.inicio
    from public.assessoria_series s
    cross join datas dia
    where public.assessoria_data_ocorre(s.inicio_em, s.fim_em, s.frequencia, dia.dia)
      and not exists (select 1 from public.assessoria_ocorrencias o
        where o.tenant_id = s.tenant_id and o.serie_id = s.id and o.original_em = dia.dia)
    union all
    select s.tenant_id, s.id, o.original_em, o.data, o.inicio
    from public.assessoria_series s
    join public.assessoria_ocorrencias o on o.tenant_id = s.tenant_id and o.serie_id = s.id
    join datas dia on dia.dia = o.data
    where not o.cancelada and public.assessoria_data_ocorre(s.inicio_em, s.fim_em, s.frequencia, o.original_em)
  )
  select d.tenant_id,
    'assessoria-demanda:' || d.id::text || ':' || to_char(d.execucao_em, 'YYYY-MM-DD') || ':' || to_char(d.inicio, 'HH24:MI:SS.US'),
    (d.execucao_em + d.inicio) at time zone 'America/Sao_Paulo'
  from public.assessoria_demandas d
  join public.assessoria_config c on c.tenant_id = d.tenant_id
  where c.modalidade in ('assessoria', 'integrada')
    and (not (c.modulos ? 'agenda') or c.modulos -> 'agenda' = 'true'::jsonb)
    and d.execucao_em is not null and d.inicio is not null and d.status not in ('Concluída', 'Cancelada')
    and not exists (select 1 from public.assessoria_series s where s.tenant_id = d.tenant_id and s.demanda_id = d.id)
  union all
  select f.tenant_id,
    'assessoria-followup:' || f.id::text || ':' || to_char(f.proximo_em, 'YYYY-MM-DD') || ':' || to_char(f.horario, 'HH24:MI:SS.US'),
    (f.proximo_em + f.horario) at time zone 'America/Sao_Paulo'
  from public.assessoria_followups f
  join public.assessoria_config c on c.tenant_id = f.tenant_id
  where c.modalidade in ('assessoria', 'integrada')
    and (not (c.modulos ? 'agenda') or c.modulos -> 'agenda' = 'true'::jsonb)
    and (not (c.modulos ? 'followups') or c.modulos -> 'followups' = 'true'::jsonb)
    and f.horario is not null and f.status not in ('Concluído', 'Cancelado')
  union all
  select r.tenant_id,
    'assessoria-serie:' || r.id::text || ':' || to_char(r.original_em, 'YYYY-MM-DD') || ':' ||
      to_char(r.data, 'YYYY-MM-DD') || ':' || to_char(r.inicio, 'HH24:MI:SS.US'),
    (r.data + r.inicio) at time zone 'America/Sao_Paulo'
  from recorrentes r
  join public.assessoria_series s on s.tenant_id = r.tenant_id and s.id = r.id
  join public.assessoria_demandas d on d.tenant_id = s.tenant_id and d.id = s.demanda_id
  join public.assessoria_config c on c.tenant_id = r.tenant_id
  where c.modalidade in ('assessoria', 'integrada')
    and (not (c.modulos ? 'agenda') or c.modulos -> 'agenda' = 'true'::jsonb)
    and d.status not in ('Concluída', 'Cancelada') and r.inicio is not null;
$$;
