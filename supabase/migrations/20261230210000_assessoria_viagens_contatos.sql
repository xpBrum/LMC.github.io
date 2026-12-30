create table if not exists public.assessoria_viagens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  titulo text not null check (char_length(btrim(titulo)) between 1 and 300),
  destino text not null default '',
  data_inicio date,
  data_fim date,
  status text not null default 'Em planejamento'
    check (status in ('Em planejamento', 'Confirmada', 'Em andamento', 'Concluída', 'Cancelada')),
  observacoes text not null default '',
  versao integer not null default 0,
  check (data_inicio is null or data_fim is null or data_fim >= data_inicio)
);

create table if not exists public.assessoria_contatos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 300),
  empresa text not null default '',
  cargo text not null default '',
  telefone text not null default '',
  email text not null default '',
  observacoes text not null default '',
  versao integer not null default 0
);

create index if not exists assessoria_viagens_tenant_status on public.assessoria_viagens(tenant_id, status, id);
create index if not exists assessoria_contatos_tenant_nome on public.assessoria_contatos(tenant_id, nome, id);

create or replace function public.atualizar_cadastro_assessoria()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.id <> old.id or new.tenant_id <> old.tenant_id then
    raise exception 'O registro não pode ser transferido para outro contratante.';
  end if;
  new.versao := old.versao + 1;
  return new;
end;
$$;
revoke all on function public.atualizar_cadastro_assessoria() from public, anon, authenticated;

do $$
declare tabela text;
begin
  foreach tabela in array array['assessoria_viagens', 'assessoria_contatos'] loop
    execute format('alter table public.%I enable row level security', tabela);
    execute format('revoke all on public.%I from public, anon, authenticated', tabela);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tabela);
    execute format('drop policy if exists assessoria_access on public.%I', tabela);
    execute format('create policy assessoria_access on public.%I for all to authenticated using (public.pode_acessar_assessoria(tenant_id)) with check (public.pode_acessar_assessoria(tenant_id))', tabela);
    execute format('drop trigger if exists assessoria_cadastro_versao on public.%I', tabela);
    execute format('create trigger assessoria_cadastro_versao before update on public.%I for each row execute function public.atualizar_cadastro_assessoria()', tabela);
  end loop;
end $$;
