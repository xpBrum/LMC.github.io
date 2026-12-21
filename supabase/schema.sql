create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.tenants
  add column if not exists active boolean not null default true;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'pending'
    check (role in ('pending', 'admin', 'superadmin')),
  tenant_id uuid references public.tenants (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint profiles_role_tenant_check check (
    (role = 'superadmin' and tenant_id is null)
    or (role = 'admin' and tenant_id is not null)
    or (role = 'pending' and tenant_id is null)
  )
);

alter table public.profiles
  add column if not exists home_tenant_id uuid references public.tenants (id) on delete set null;

alter table public.profiles
  add column if not exists must_change_password boolean not null default false;

alter table public.profiles
  add column if not exists active boolean not null default true;

alter table public.profiles
  add column if not exists temp_password_expires_at timestamptz;

create table if not exists public.tenant_data (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  data jsonb not null default '{
    "services": [],
    "scripts": [],
    "ops": [],
    "questions": [],
    "media": [],
    "docs": [],
    "clients": [],
    "leads": [],
    "packages": [],
    "events": [],
    "links": [],
    "clinic": {
      "name": "",
      "subtitle": "",
      "legal": "",
      "company": "",
      "cnpj": "",
      "address": "",
      "phone": "",
      "email": "",
      "logo": ""
    },
    "hours": {
      "0": "",
      "1": "",
      "2": "",
      "3": "",
      "4": "",
      "5": "",
      "6": ""
    }
  }'::jsonb,
  updated_at timestamptz not null default now(),
  version integer not null default 0
);

create or replace function public.create_pending_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, role)
  values (new.id, 'pending')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists lmc_create_pending_profile_after_signup on auth.users;
create trigger lmc_create_pending_profile_after_signup
  after insert on auth.users
  for each row execute function public.create_pending_profile();

create or replace function public.current_user_is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'superadmin'
      and active
  )
  and coalesce((select auth.jwt()->>'aal'), '') = 'aal2';
$$;

create or replace function public.current_user_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select tenant_id
  from public.profiles
  where id = (select auth.uid())
    and role = 'admin'
    and active
    and not must_change_password
    and (
      temp_password_expires_at is null
      or temp_password_expires_at > now()
    )
    and exists (
      select 1
      from public.tenants
      where public.tenants.id = profiles.tenant_id
        and public.tenants.active
    );
$$;

revoke all on function public.create_pending_profile() from public, anon, authenticated;
revoke all on function public.current_user_is_superadmin() from public, anon;
revoke all on function public.current_user_tenant_id() from public, anon;
grant execute on function public.current_user_is_superadmin() to authenticated;
grant execute on function public.current_user_tenant_id() to authenticated;

alter table public.profiles enable row level security;
alter table public.tenants enable row level security;
alter table public.tenant_data enable row level security;

drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists tenants_select_accessible on public.tenants;
create policy tenants_select_accessible
  on public.tenants for select to authenticated
  using (
    public.current_user_is_superadmin()
    or id = (select public.current_user_tenant_id())
  );

drop policy if exists tenant_data_select_accessible on public.tenant_data;
create policy tenant_data_select_accessible
  on public.tenant_data for select to authenticated
  using (
    public.current_user_is_superadmin()
    or tenant_id = (select public.current_user_tenant_id())
  );

drop policy if exists tenant_data_insert_accessible on public.tenant_data;
create policy tenant_data_insert_accessible
  on public.tenant_data for insert to authenticated
  with check (
    public.current_user_is_superadmin()
    or tenant_id = (select public.current_user_tenant_id())
  );

drop policy if exists tenant_data_update_accessible on public.tenant_data;
create policy tenant_data_update_accessible
  on public.tenant_data for update to authenticated
  using (
    public.current_user_is_superadmin()
    or tenant_id = (select public.current_user_tenant_id())
  )
  with check (
    public.current_user_is_superadmin()
    or tenant_id = (select public.current_user_tenant_id())
  );

revoke all on public.profiles, public.tenants, public.tenant_data from anon, authenticated;
grant select on public.profiles, public.tenants to authenticated;
grant select, insert, update on public.tenant_data to authenticated;
grant select, insert, update on public.profiles to service_role;
grant select, insert, delete on public.tenants to service_role;
grant insert on public.tenant_data to service_role;

insert into storage.buckets (id, name, public, file_size_limit)
values ('tenant-media', 'tenant-media', false, 10485760)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760;

drop policy if exists tenant_media_select_accessible on storage.objects;
create policy tenant_media_select_accessible
  on storage.objects for select to authenticated
  using (
    bucket_id = 'tenant-media'
    and (
      public.current_user_is_superadmin()
      or split_part(name, '/', 1) = (select public.current_user_tenant_id())::text
    )
  );

drop policy if exists tenant_media_insert_accessible on storage.objects;
create policy tenant_media_insert_accessible
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'tenant-media'
    and (
      public.current_user_is_superadmin()
      or split_part(name, '/', 1) = (select public.current_user_tenant_id())::text
    )
  );

drop policy if exists tenant_media_delete_accessible on storage.objects;
create policy tenant_media_delete_accessible
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'tenant-media'
    and (
      public.current_user_is_superadmin()
      or split_part(name, '/', 1) = (select public.current_user_tenant_id())::text
    )
  );
