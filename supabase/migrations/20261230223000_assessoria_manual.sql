create table if not exists public.assessoria_manual (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  titulo text not null check (char_length(btrim(titulo)) between 1 and 300),
  conteudo text not null check (char_length(btrim(conteudo)) between 1 and 20000),
  versao integer not null default 0
);

create index if not exists assessoria_manual_tenant_titulo on public.assessoria_manual(tenant_id, titulo, id);
alter table public.assessoria_manual enable row level security;
revoke all on public.assessoria_manual from public, anon, authenticated;
grant select, insert, update, delete on public.assessoria_manual to authenticated;

drop policy if exists assessoria_modulo_access on public.assessoria_manual;
create policy assessoria_modulo_access on public.assessoria_manual for all to authenticated
using (public.modulo_assessoria_habilitado(tenant_id, 'manual'))
with check (public.modulo_assessoria_habilitado(tenant_id, 'manual'));

drop trigger if exists assessoria_cadastro_versao on public.assessoria_manual;
create trigger assessoria_cadastro_versao before update on public.assessoria_manual
for each row execute function public.atualizar_cadastro_assessoria();
