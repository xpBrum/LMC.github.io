create table if not exists public.assessoria_rotinas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  titulo text not null check (char_length(btrim(titulo)) between 1 and 300),
  descricao text not null default '',
  frequencia text not null default 'Sob demanda'
    check (frequencia in ('Diária', 'Semanal', 'Quinzenal', 'Mensal', 'Trimestral', 'Anual', 'Sob demanda')),
  proxima_em date,
  status text not null default 'Ativa' check (status in ('Ativa', 'Pausada', 'Concluída')),
  observacoes text not null default '',
  versao integer not null default 0
);

create index if not exists assessoria_rotinas_tenant_titulo on public.assessoria_rotinas(tenant_id, titulo, id);
alter table public.assessoria_rotinas enable row level security;
revoke all on public.assessoria_rotinas from public, anon, authenticated;
grant select, insert, update, delete on public.assessoria_rotinas to authenticated;

drop policy if exists assessoria_modulo_access on public.assessoria_rotinas;
create policy assessoria_modulo_access on public.assessoria_rotinas for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'rotinas'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'rotinas'));

drop trigger if exists assessoria_cadastro_versao on public.assessoria_rotinas;
create trigger assessoria_cadastro_versao before update on public.assessoria_rotinas
for each row execute function public.atualizar_cadastro_assessoria();
