create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  endpoint text not null unique check (
    char_length(endpoint) between 1 and 2048
    and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)(/|$)'
  ),
  p256dh text not null check (char_length(p256dh) between 1 and 256),
  auth_key text not null check (char_length(auth_key) between 1 and 128),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
create index if not exists agenda_notifications_created_idx on public.agenda_notifications(created_at);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists push_subscriptions_insert_own on public.push_subscriptions;
create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

create table if not exists public.push_jobs (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  job_key text not null,
  kind text not null check (kind in ('change', 'reminder', 'test')),
  starts_at timestamptz,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  attempts integer not null default 0,
  retry_after timestamptz not null default now(),
  unique (subscription_id, tenant_id, job_key)
);
create index if not exists push_jobs_pending_idx on public.push_jobs(retry_after, created_at)
  where delivered_at is null and attempts < 5;
create index if not exists push_jobs_created_idx on public.push_jobs(created_at);

alter table public.push_jobs enable row level security;
revoke all on public.push_jobs from public, anon, authenticated;

create or replace function public.push_public_key()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret
  from vault.decrypted_secrets
  where name = 'lmc_vapid_public_key'
  limit 1;
$$;

create or replace function public.push_enqueue_test(p_endpoint text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subscription_id uuid;
  selected_tenant uuid;
begin
  select s.id into v_subscription_id
  from public.push_subscriptions s
  join public.profiles p on p.id = s.user_id and p.active
    and not p.must_change_password
    and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
  where s.user_id = (select auth.uid()) and s.endpoint = p_endpoint;
  if v_subscription_id is null then
    raise exception 'Inscrição de notificações não encontrada.';
  end if;

  select t.id into selected_tenant
  from public.profiles p
  join public.tenants t on t.active
    and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = t.id))
  where p.id = (select auth.uid())
  order by t.id
  limit 1;
  if selected_tenant is null then
    raise exception 'Nenhuma empresa ativa disponível.';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_subscription_id::text));
  if exists (
    select 1 from public.push_jobs j
    where j.subscription_id = v_subscription_id
      and j.kind = 'test' and j.created_at > now() - interval '1 minute'
  ) then
    raise exception 'Aguarde um minuto antes de enviar outro teste.';
  end if;
  insert into public.push_jobs (subscription_id, tenant_id, job_key, kind)
  values (v_subscription_id, selected_tenant, 'test:' || gen_random_uuid()::text, 'test');
end;
$$;

create or replace function public.push_collect_and_claim(p_limit integer default 25)
returns table (job_id uuid, endpoint text, p256dh text, auth_key text, kind text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_jobs
  where created_at < now() - interval '7 days';

  insert into public.push_jobs (subscription_id, tenant_id, job_key, kind)
  select s.id, n.tenant_id, 'change:' || n.id::text, 'change'
  from public.push_subscriptions s
  join public.profiles p on p.id = s.user_id and p.active
    and not p.must_change_password
    and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
  join public.agenda_notifications n on n.created_at >= s.created_at
    and n.created_at >= now() - interval '1 day'
    and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = n.tenant_id))
  join public.tenants t on t.id = n.tenant_id and t.active
  on conflict (subscription_id, tenant_id, job_key) do nothing;

  insert into public.push_jobs (subscription_id, tenant_id, job_key, kind, starts_at)
  select s.id, t.id, 'reminder:' || (event.value->>'date') || ':' || (event.value->>'start'),
    'reminder', times.starts_at
  from public.push_subscriptions s
  join public.profiles p on p.id = s.user_id and p.active
    and not p.must_change_password
    and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
  join public.tenants t on t.active
    and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = t.id))
  join public.tenant_data d on d.tenant_id = t.id
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(d.data->'events') = 'array' then d.data->'events' else '[]'::jsonb end
  ) event(value)
  cross join lateral (
    select case
      when pg_input_is_valid((event.value->>'date') || ' ' || (event.value->>'start'), 'timestamp without time zone')
      then ((event.value->>'date') || ' ' || (event.value->>'start'))::timestamp
        at time zone 'America/Sao_Paulo'
    end as starts_at
  ) times
  where event.value->>'kind' = 'Atendimento'
    and coalesce(event.value->>'status', '') not in ('Cancelado', 'Realizado')
    and times.starts_at > now() + interval '25 minutes'
    and times.starts_at <= now() + interval '30 minutes'
  on conflict (subscription_id, tenant_id, job_key) do nothing;

  return query
  with selected as (
    select j.id
    from public.push_jobs j
    join public.push_subscriptions s on s.id = j.subscription_id
    join public.profiles p on p.id = s.user_id and p.active
      and not p.must_change_password
      and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
    join public.tenants t on t.id = j.tenant_id and t.active
      and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = t.id))
    where j.delivered_at is null and j.retry_after <= now() and j.attempts < 5
      and (
        j.kind in ('change', 'test')
        or (
          j.starts_at > now()
          and exists (
            select 1
            from public.tenant_data d
            cross join lateral jsonb_array_elements(
              case when jsonb_typeof(d.data->'events') = 'array' then d.data->'events' else '[]'::jsonb end
            ) event(value)
            where d.tenant_id = j.tenant_id
              and event.value->>'kind' = 'Atendimento'
              and coalesce(event.value->>'status', '') not in ('Cancelado', 'Realizado')
              and 'reminder:' || (event.value->>'date') || ':' || (event.value->>'start') = j.job_key
          )
        )
      )
    order by j.created_at
    limit greatest(1, least(p_limit, 100))
    for update of j skip locked
  ), claimed as (
    update public.push_jobs j
    set attempts = j.attempts + 1, retry_after = now() + interval '3 minutes'
    from selected
    where j.id = selected.id
    returning j.id, j.subscription_id, j.kind
  )
  select claimed.id, s.endpoint, s.p256dh, s.auth_key, claimed.kind
  from claimed join public.push_subscriptions s on s.id = claimed.subscription_id;
end;
$$;

create or replace function public.push_finish(p_job_id uuid, p_result text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_result = 'delivered' then
    update public.push_jobs set delivered_at = now() where id = p_job_id;
  elsif p_result = 'expired' then
    delete from public.push_subscriptions
    where id = (select subscription_id from public.push_jobs where id = p_job_id);
  elsif p_result <> 'retry' then
    raise exception 'Resultado push inválido';
  end if;
end;
$$;

revoke all on function public.push_public_key() from public, anon;
grant execute on function public.push_public_key() to authenticated;
revoke all on function public.push_enqueue_test(text) from public, anon;
grant execute on function public.push_enqueue_test(text) to authenticated;
revoke all on function public.push_collect_and_claim(integer) from public, anon, authenticated;
revoke all on function public.push_finish(uuid, text) from public, anon, authenticated;
grant execute on function public.push_collect_and_claim(integer) to service_role;
grant execute on function public.push_finish(uuid, text) to service_role;
