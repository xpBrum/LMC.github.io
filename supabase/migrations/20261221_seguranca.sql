alter table public.tenant_data add column if not exists version integer not null default 0;
alter table public.profiles add column if not exists temp_password_expires_at timestamptz;

update storage.buckets
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array[
      'image/png',
      'image/jpeg',
      'image/webp',
      'video/mp4',
      'application/pdf'
    ]
where id = 'tenant-media';

create or replace function public.validate_tenant_data()
returns trigger language plpgsql set search_path = ''
as $$
declare coll text;
item jsonb;
pat text;
begin
  if pg_column_size(new.data) > 5 * 1024 * 1024 then
    raise exception 'Dados da empresa excedem o limite de 5 MB.';
  end if;
  pat := '^storage://' || new.tenant_id::text || '/[0-9a-f-]{36}$';
  foreach coll in array array['media','docs'] loop
    for item in select * from jsonb_array_elements(coalesce(new.data->coll, '[]'::jsonb)) loop
      if coalesce(item->>'data', '') <> '' and coalesce(item->>'data', '') !~ pat then
        raise exception 'Referencia de arquivo invalida em %.', coll;
      end if;
    end loop;
  end loop;
  if coalesce(new.data->'clinic'->>'logo', '') <> ''
     and (new.data->'clinic'->>'logo') !~ pat then
    raise exception 'Referencia de logo invalida.';
  end if;
  return new;
end $$;

drop trigger if exists lmc_validate_tenant_data on public.tenant_data;
create trigger lmc_validate_tenant_data
  before insert or update on public.tenant_data
  for each row execute function public.validate_tenant_data();

create or replace function public.bump_tenant_data()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists lmc_bump_tenant_data on public.tenant_data;
create trigger lmc_bump_tenant_data
  before update on public.tenant_data
  for each row execute function public.bump_tenant_data();

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  target text,
  detail jsonb
);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from public, anon, authenticated;
grant select on public.audit_log to authenticated;
grant insert on public.audit_log to service_role;
drop policy if exists audit_select_superadmin on public.audit_log;
create policy audit_select_superadmin on public.audit_log for select to authenticated
  using (public.current_user_is_superadmin());
