-- Os dados da assessoria ficam separados de tenant_data: administradores
-- existentes não recebem acesso automaticamente.
create table if not exists public.assessoria_config (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  modalidade text not null default 'atendimento'
    check (modalidade in ('atendimento', 'assessoria', 'integrada')),
  modulos jsonb not null default '{}'::jsonb check (jsonb_typeof(modulos) = 'object'),
  cor text not null default '#79658f' check (cor ~ '^#[0-9a-fA-F]{6}$')
);

create table if not exists public.assessoria_acessos (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (tenant_id, user_id)
);

create or replace function public.pode_acessar_assessoria(p_tenant uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.tenants t where t.id = p_tenant and t.active)
    and (
      public.current_user_is_superadmin()
      or (
        p_tenant = public.current_user_tenant_id()
        and exists (
          select 1 from public.assessoria_acessos a
          where a.tenant_id = p_tenant and a.user_id = (select auth.uid())
        )
      )
    );
$$;
revoke all on function public.pode_acessar_assessoria(uuid) from public, anon;
grant execute on function public.pode_acessar_assessoria(uuid) to authenticated;

create or replace function public.validar_acesso_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = new.user_id and p.tenant_id = new.tenant_id and p.role = 'admin'
  ) then
    raise exception 'O administrador deve pertencer ao contratante.';
  end if;
  return new;
end;
$$;
drop trigger if exists assessoria_validar_acesso on public.assessoria_acessos;
create trigger assessoria_validar_acesso before insert or update on public.assessoria_acessos
for each row execute function public.validar_acesso_assessoria();
revoke all on function public.validar_acesso_assessoria() from public, anon, authenticated;

alter table public.assessoria_config enable row level security;
alter table public.assessoria_acessos enable row level security;
revoke all on public.assessoria_config, public.assessoria_acessos from public, anon, authenticated;
grant select, insert, update on public.assessoria_config to authenticated;
grant select, insert, delete on public.assessoria_acessos to authenticated;

drop policy if exists assessoria_config_select on public.assessoria_config;
create policy assessoria_config_select on public.assessoria_config for select to authenticated
using (public.current_user_is_superadmin() or tenant_id = public.current_user_tenant_id());
drop policy if exists assessoria_config_write on public.assessoria_config;
create policy assessoria_config_write on public.assessoria_config for all to authenticated
using (public.current_user_is_superadmin()) with check (public.current_user_is_superadmin());
drop policy if exists assessoria_acessos_select on public.assessoria_acessos;
create policy assessoria_acessos_select on public.assessoria_acessos for select to authenticated
using (public.current_user_is_superadmin() or user_id = (select auth.uid()));
drop policy if exists assessoria_acessos_write on public.assessoria_acessos;
create policy assessoria_acessos_write on public.assessoria_acessos for all to authenticated
using (public.current_user_is_superadmin()) with check (public.current_user_is_superadmin());

create or replace function public.salvar_config_assessoria(
  p_tenant uuid, p_modalidade text, p_cor text, p_modulos jsonb, p_conceder uuid[], p_revogar uuid[]
)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.current_user_is_superadmin() then
    raise exception 'Apenas a superadmin pode alterar a configuração.';
  end if;
  if p_conceder is null or p_revogar is null or exists (
    select 1 from unnest(p_conceder || p_revogar) a(id)
    where a.id is null or not exists (
      select 1 from public.profiles p where p.id = a.id and p.role = 'admin' and p.tenant_id = p_tenant
    )
  ) then raise exception 'A lista contém administradores de outro contratante.'; end if;
  insert into public.assessoria_config (tenant_id, modalidade, cor, modulos)
  values (p_tenant, p_modalidade, p_cor, p_modulos)
  on conflict (tenant_id) do update set modalidade = excluded.modalidade, cor = excluded.cor, modulos = excluded.modulos;
  delete from public.assessoria_acessos where tenant_id = p_tenant and user_id = any(p_revogar);
  insert into public.assessoria_acessos (tenant_id, user_id)
  select p_tenant, id from unnest(p_conceder) a(id) on conflict do nothing;
end;
$$;
revoke all on function public.salvar_config_assessoria(uuid, text, text, jsonb, uuid[], uuid[]) from public, anon;
grant execute on function public.salvar_config_assessoria(uuid, text, text, jsonb, uuid[], uuid[]) to authenticated;

create table if not exists public.assessoria_categorias (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 120),
  unique (tenant_id, nome)
);

create or replace function public.criar_categorias_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.assessoria_categorias (tenant_id, nome)
  select new.tenant_id, nome from unnest(array[
    'Reunião corporativa', 'Compromisso pessoal', 'Passagem aérea', 'Hospedagem',
    'Transporte', 'Viagem corporativa', 'Viagem pessoal', 'Planilha de despesas',
    'Invoice', 'Registro de marca', 'Administrativo', 'Outros'
  ]) as nome
  on conflict (tenant_id, nome) do nothing;
  return new;
end;
$$;
revoke all on function public.criar_categorias_assessoria() from public, anon, authenticated;
drop trigger if exists assessoria_config_categorias on public.assessoria_config;
create trigger assessoria_config_categorias after insert on public.assessoria_config
for each row execute function public.criar_categorias_assessoria();

create table if not exists public.assessoria_demandas (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  titulo text not null check (char_length(btrim(titulo)) between 1 and 300),
  recebido_em timestamptz not null default now(),
  solicitante text not null default '',
  area text not null default '',
  canal text not null default '',
  categoria text not null default '',
  descricao text not null default '',
  prioridade text not null default 'Normal',
  prazo timestamptz,
  execucao_em date,
  inicio time,
  termino time,
  status text not null default 'Recebida' check (status in (
    'Recebida', 'Programada', 'Em andamento', 'Aguardando terceiros',
    'Aguardando contratante', 'Aguardando aprovação', 'Aguardando pagamento',
    'Concluída', 'Cancelada'
  )),
  proxima_acao text not null default '',
  observacoes text not null default '',
  minutos integer not null default 0 check (minutos >= 0),
  concluido_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  versao integer not null default 0,
  unique (tenant_id, id),
  check ((inicio is null and termino is null) or
    (execucao_em is not null and inicio is not null and termino is not null and inicio < termino))
);

create table if not exists public.assessoria_followups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  demanda_id bigint not null,
  responsavel text not null default '',
  canal text not null default '',
  assunto text not null default '',
  ultimo_contato date,
  proxima_acao text not null default '',
  proximo_em date not null,
  horario time,
  resposta text not null default '',
  observacoes text not null default '',
  status text not null default 'Pendente' check (status in (
    'Pendente', 'Contato realizado', 'Aguardando retorno', 'Respondido',
    'Reprogramado', 'Concluído', 'Cancelado'
  )),
  versao integer not null default 0,
  foreign key (tenant_id, demanda_id) references public.assessoria_demandas(tenant_id, id) on delete cascade
);

create table if not exists public.assessoria_historico (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  demanda_id bigint not null,
  criado_em timestamptz not null default now(),
  autor_id uuid default auth.uid() references auth.users(id) on delete set null,
  tipo text not null default 'Registro',
  descricao text not null default '',
  detalhes jsonb not null default '{}'::jsonb,
  foreign key (tenant_id, demanda_id) references public.assessoria_demandas(tenant_id, id) on delete cascade
);

create table if not exists public.assessoria_modelos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 120),
  categoria text not null default '',
  etapas jsonb not null default '[]'::jsonb check (jsonb_typeof(etapas) = 'array')
);
create unique index if not exists assessoria_modelos_categoria_unica
  on public.assessoria_modelos(tenant_id, categoria) where categoria <> '';

create table if not exists public.assessoria_checklist (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  demanda_id bigint not null,
  descricao text not null check (char_length(btrim(descricao)) between 1 and 500),
  concluido boolean not null default false,
  posicao integer not null default 0,
  foreign key (tenant_id, demanda_id) references public.assessoria_demandas(tenant_id, id) on delete cascade
);

create or replace function public.validar_modelo_assessoria()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if jsonb_typeof(new.etapas) <> 'array' or jsonb_array_length(new.etapas) > 200 then
    raise exception 'O modelo deve conter até 200 etapas.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(new.etapas) e
    where jsonb_typeof(e) <> 'string' or char_length(btrim(e #>> '{}')) not between 1 and 500
  ) then raise exception 'Cada etapa deve conter de 1 a 500 caracteres.'; end if;
  return new;
end;
$$;
drop trigger if exists assessoria_validar_modelo on public.assessoria_modelos;
create trigger assessoria_validar_modelo before insert or update on public.assessoria_modelos
for each row execute function public.validar_modelo_assessoria();

create or replace function public.copiar_checklist_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.assessoria_checklist (tenant_id, demanda_id, descricao, posicao)
  select new.tenant_id, new.id, etapas.valor, etapas.ordem
  from public.assessoria_modelos m
  cross join lateral jsonb_array_elements_text(m.etapas) with ordinality as etapas(valor, ordem)
  where m.tenant_id = new.tenant_id and m.categoria = new.categoria and m.categoria <> '';
  return new;
end;
$$;
revoke all on function public.copiar_checklist_assessoria() from public, anon, authenticated;
drop trigger if exists assessoria_copiar_checklist on public.assessoria_demandas;
create trigger assessoria_copiar_checklist after insert on public.assessoria_demandas
for each row execute function public.copiar_checklist_assessoria();

create index if not exists assessoria_demandas_tenant_prazo on public.assessoria_demandas(tenant_id, prazo);
create index if not exists assessoria_followups_tenant_data on public.assessoria_followups(tenant_id, proximo_em);
create index if not exists assessoria_historico_demanda on public.assessoria_historico(tenant_id, demanda_id, criado_em);

create or replace function public.renomear_categoria_assessoria(p_id uuid, p_nome text)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  v_tenant uuid;
  v_nome text;
begin
  select tenant_id, nome into v_tenant, v_nome
  from public.assessoria_categorias where id = p_id for update;
  if not found then raise exception 'Categoria não encontrada.'; end if;
  if char_length(btrim(p_nome)) not between 1 and 120 then
    raise exception 'Informe um nome válido para a categoria.';
  end if;
  update public.assessoria_categorias set nome = btrim(p_nome) where id = p_id;
  update public.assessoria_modelos set categoria = btrim(p_nome)
    where tenant_id = v_tenant and categoria = v_nome;
  update public.assessoria_demandas set categoria = btrim(p_nome)
    where tenant_id = v_tenant and categoria = v_nome;
end;
$$;
revoke all on function public.renomear_categoria_assessoria(uuid, text) from public, anon;
grant execute on function public.renomear_categoria_assessoria(uuid, text) to authenticated;

create or replace function public.adicionar_etapa_assessoria(p_demanda bigint, p_descricao text)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare
  v_tenant uuid;
  v_posicao integer;
  v_id uuid;
begin
  select tenant_id into v_tenant from public.assessoria_demandas where id = p_demanda for update;
  if not found then raise exception 'Demanda não encontrada.'; end if;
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
revoke all on function public.adicionar_etapa_assessoria(bigint, text) from public, anon;
grant execute on function public.adicionar_etapa_assessoria(bigint, text) to authenticated;

create or replace function public.mover_etapa_assessoria(p_id uuid, p_direcao integer)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  etapa public.assessoria_checklist%rowtype;
  vizinha public.assessoria_checklist%rowtype;
begin
  if p_direcao not in (-1, 1) then raise exception 'Direção inválida.'; end if;
  select * into etapa from public.assessoria_checklist where id = p_id;
  if not found then raise exception 'Etapa não encontrada.'; end if;
  perform 1 from public.assessoria_checklist
    where tenant_id = etapa.tenant_id and demanda_id = etapa.demanda_id order by id for update;
  select * into etapa from public.assessoria_checklist where id = p_id;
  if p_direcao = -1 then
    select * into vizinha from public.assessoria_checklist
      where tenant_id = etapa.tenant_id and demanda_id = etapa.demanda_id
        and (posicao, id) < (etapa.posicao, etapa.id)
      order by posicao desc, id desc limit 1;
  else
    select * into vizinha from public.assessoria_checklist
      where tenant_id = etapa.tenant_id and demanda_id = etapa.demanda_id
        and (posicao, id) > (etapa.posicao, etapa.id)
      order by posicao, id limit 1;
  end if;
  if not found then return; end if;
  if etapa.posicao = vizinha.posicao then raise exception 'Posições duplicadas; atualize o checklist.'; end if;
  update public.assessoria_checklist
  set posicao = case when id = etapa.id then vizinha.posicao else etapa.posicao end
  where id in (etapa.id, vizinha.id) and tenant_id = etapa.tenant_id and demanda_id = etapa.demanda_id;
end;
$$;
revoke all on function public.mover_etapa_assessoria(uuid, integer) from public, anon;
grant execute on function public.mover_etapa_assessoria(uuid, integer) to authenticated;

do $$
declare tabela text;
begin
  foreach tabela in array array['assessoria_categorias', 'assessoria_demandas',
    'assessoria_followups', 'assessoria_modelos', 'assessoria_checklist'] loop
    execute format('alter table public.%I enable row level security', tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', tabela);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tabela);
    execute format('drop policy if exists assessoria_access on public.%I', tabela);
    execute format('create policy assessoria_access on public.%I for all to authenticated using (public.pode_acessar_assessoria(tenant_id)) with check (public.pode_acessar_assessoria(tenant_id))', tabela);
  end loop;
end $$;

alter table public.assessoria_historico enable row level security;
revoke all on public.assessoria_historico from public, anon, authenticated;
grant select, insert on public.assessoria_historico to authenticated;
drop policy if exists assessoria_historico_select on public.assessoria_historico;
create policy assessoria_historico_select on public.assessoria_historico for select to authenticated
using (public.pode_acessar_assessoria(tenant_id));
drop policy if exists assessoria_historico_insert on public.assessoria_historico;
create policy assessoria_historico_insert on public.assessoria_historico for insert to authenticated
with check (public.pode_acessar_assessoria(tenant_id) and autor_id = (select auth.uid()));
grant usage, select on sequence public.assessoria_demandas_id_seq, public.assessoria_historico_id_seq to authenticated;

create or replace function public.registrar_alteracao_assessoria()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_demanda bigint;
begin
  if tg_table_name = 'assessoria_demandas' then
    v_demanda := new.id;
  else
    v_demanda := new.demanda_id;
  end if;
  insert into public.assessoria_historico (tenant_id, demanda_id, autor_id, tipo, descricao, detalhes)
  values (new.tenant_id, v_demanda,
    auth.uid(), case when tg_table_name = 'assessoria_demandas' then 'Demanda' else 'Follow-up' end,
    case when tg_op = 'INSERT' then 'Criado' else 'Alterado' end,
    jsonb_build_object('antes', case when tg_op = 'UPDATE' then to_jsonb(old) else null end, 'depois', to_jsonb(new)));
  return new;
end;
$$;
create or replace function public.atualizar_data_assessoria()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.atualizado_em := now();
  new.versao := old.versao + 1;
  return new;
end;
$$;
drop trigger if exists assessoria_demanda_atualizada on public.assessoria_demandas;
create trigger assessoria_demanda_atualizada before update on public.assessoria_demandas
for each row execute function public.atualizar_data_assessoria();
create or replace function public.atualizar_versao_followup()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.versao := old.versao + 1;
  return new;
end;
$$;
drop trigger if exists assessoria_followup_versao on public.assessoria_followups;
create trigger assessoria_followup_versao before update on public.assessoria_followups
for each row execute function public.atualizar_versao_followup();
revoke all on function public.registrar_alteracao_assessoria() from public, anon, authenticated;
drop trigger if exists assessoria_demanda_historico on public.assessoria_demandas;
create trigger assessoria_demanda_historico after insert or update on public.assessoria_demandas
for each row execute function public.registrar_alteracao_assessoria();
drop trigger if exists assessoria_followup_historico on public.assessoria_followups;
create trigger assessoria_followup_historico after insert or update on public.assessoria_followups
for each row execute function public.registrar_alteracao_assessoria();
