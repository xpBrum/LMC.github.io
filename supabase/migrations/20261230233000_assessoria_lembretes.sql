create or replace function public.push_atividades_assessoria()
returns table (tenant_id uuid, job_key text, starts_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select d.tenant_id,
    'assessoria-demanda:' || d.id::text || ':' || to_char(d.execucao_em, 'YYYY-MM-DD') || ':' || to_char(d.inicio, 'HH24:MI:SS.US'),
    (d.execucao_em + d.inicio) at time zone 'America/Sao_Paulo'
  from public.assessoria_demandas d
  join public.assessoria_config c on c.tenant_id = d.tenant_id
  where c.modalidade in ('assessoria', 'integrada')
    and (not (c.modulos ? 'agenda') or c.modulos -> 'agenda' = 'true'::jsonb)
    and d.execucao_em is not null and d.inicio is not null
    and d.status not in ('Concluída', 'Cancelada')
  union all
  select f.tenant_id,
    'assessoria-followup:' || f.id::text || ':' || to_char(f.proximo_em, 'YYYY-MM-DD') || ':' || to_char(f.horario, 'HH24:MI:SS.US'),
    (f.proximo_em + f.horario) at time zone 'America/Sao_Paulo'
  from public.assessoria_followups f
  join public.assessoria_config c on c.tenant_id = f.tenant_id
  where c.modalidade in ('assessoria', 'integrada')
    and (not (c.modulos ? 'agenda') or c.modulos -> 'agenda' = 'true'::jsonb)
    and (not (c.modulos ? 'followups') or c.modulos -> 'followups' = 'true'::jsonb)
    and f.horario is not null and f.status not in ('Concluído', 'Cancelado');
$$;
revoke all on function public.push_atividades_assessoria() from public, anon, authenticated;

alter function public.push_collect_and_claim(integer) rename to push_collect_legacy_and_claim;
revoke all on function public.push_collect_legacy_and_claim(integer) from public, anon, authenticated;

create function public.push_collect_and_claim(p_limit integer default 25)
returns table (job_id uuid, endpoint text, p256dh text, auth_key text, kind text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_limit integer := greatest(1, least(p_limit, 100));
  v_claimed integer;
begin
  insert into public.push_jobs (subscription_id, tenant_id, job_key, kind, starts_at)
  select s.id, a.tenant_id, a.job_key, 'reminder', a.starts_at
  from public.push_atividades_assessoria() a
  join public.tenants t on t.id = a.tenant_id and t.active
  join public.profiles p on p.active and not p.must_change_password
    and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
    and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = a.tenant_id
      and exists (select 1 from public.assessoria_acessos ac where ac.tenant_id = a.tenant_id and ac.user_id = p.id)))
  join public.push_subscriptions s on s.user_id = p.id
  where a.starts_at > now() + interval '25 minutes'
    and a.starts_at <= now() + interval '30 minutes'
  on conflict (subscription_id, tenant_id, job_key) do nothing;

  return query select * from public.push_collect_legacy_and_claim(v_limit);
  get diagnostics v_claimed = row_count;
  if v_claimed >= v_limit then return; end if;

  return query
  with selected as (
    select j.id
    from public.push_jobs j
    join public.push_subscriptions s on s.id = j.subscription_id
    join public.profiles p on p.id = s.user_id and p.active and not p.must_change_password
      and (p.temp_password_expires_at is null or p.temp_password_expires_at > now())
    join public.tenants t on t.id = j.tenant_id and t.active
    join public.push_atividades_assessoria() a on a.tenant_id = j.tenant_id
      and a.job_key = j.job_key and a.starts_at = j.starts_at
    where j.kind = 'reminder' and j.delivered_at is null and j.retry_after <= now()
      and j.attempts < 5 and j.starts_at > now()
      and (p.role = 'superadmin' or (p.role = 'admin' and p.tenant_id = j.tenant_id
        and exists (select 1 from public.assessoria_acessos ac where ac.tenant_id = j.tenant_id and ac.user_id = p.id)))
    order by j.created_at
    limit v_limit - v_claimed
    for update of j skip locked
  ), claimed as (
    update public.push_jobs j
    set attempts = j.attempts + 1, retry_after = now() + interval '3 minutes'
    from selected where j.id = selected.id
    returning j.id, j.subscription_id, j.kind
  )
  select claimed.id, s.endpoint, s.p256dh, s.auth_key, claimed.kind
  from claimed join public.push_subscriptions s on s.id = claimed.subscription_id;
end;
$$;
revoke all on function public.push_collect_and_claim(integer) from public, anon, authenticated;
grant execute on function public.push_collect_and_claim(integer) to service_role;
