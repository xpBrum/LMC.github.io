create extension if not exists pg_cron;
create schema if not exists lmc_push_private;
revoke all on schema lmc_push_private from public, anon, authenticated;
create extension if not exists http with schema lmc_push_private;

create or replace function lmc_push_private.dispatch()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  response_status integer;
begin
  perform lmc_push_private.http_set_curlopt('CURLOPT_TIMEOUT_MS', '120000');
  select response.status into response_status
  from lmc_push_private.http((
    'POST',
    'https://mwpfnaeekonatwpweptr.supabase.co/functions/v1/push-dispatch',
    array[
      lmc_push_private.http_header(
        'x-lmc-push-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'lmc_push_dispatch_secret' limit 1)
      )
    ],
    'application/json',
    '{}'
  )::lmc_push_private.http_request) response;
  if response_status is distinct from 200 then
    raise exception 'Falha ao executar envio push (HTTP %).', response_status;
  end if;
end;
$$;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'lmc_push_dispatch_secret') then
    raise exception 'O segredo do agendador push ainda não está configurado.';
  end if;
  if exists (select 1 from cron.job where jobname = 'lmc-push-dispatch') then
    raise exception 'Já existe um agendamento lmc-push-dispatch. Confira-o antes de continuar.';
  end if;
  perform cron.schedule(
    'lmc-push-dispatch',
    '* * * * *',
    'select lmc_push_private.dispatch();'
  );
end;
$$;
