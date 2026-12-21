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
