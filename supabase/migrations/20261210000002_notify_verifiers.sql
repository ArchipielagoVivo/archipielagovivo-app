-- =====================================================================
-- Aviso a verificadores al llegar una inscripción nueva
-- =====================================================================
-- Al insertar una entidad con verification_status = 'pending' se llama
-- (de forma asíncrona, con pg_net) a la Edge Function notify-verifiers.
--
-- Configuración, una vez por instancia (SQL Editor de Supabase):
--
--   select vault.create_secret(
--     'https://<proyecto>.supabase.co/functions/v1/notify-verifiers',
--     'notify_verifiers_url');
--   select vault.create_secret('<un valor largo y aleatorio>', 'notify_verifiers_secret');
--
-- y en la función: supabase secrets set NOTIFY_SECRET=<el mismo valor> …
-- Si los secretos no existen, el trigger no hace nada (el alta no falla).
-- =====================================================================

create extension if not exists pg_net with schema extensions;

create or replace function public.notify_verifiers_on_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fn_url    text;
  fn_secret text;
begin
  if new.verification_status is distinct from 'pending' then
    return new;
  end if;

  select decrypted_secret into fn_url
  from vault.decrypted_secrets where name = 'notify_verifiers_url';

  select decrypted_secret into fn_secret
  from vault.decrypted_secrets where name = 'notify_verifiers_secret';

  if fn_url is null or fn_secret is null then
    return new;
  end if;

  perform net.http_post(
    url     := fn_url,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-notify-secret', fn_secret
    ),
    body    := jsonb_build_object(
      'type', 'INSERT',
      'table', 'entities',
      'record', jsonb_build_object(
        'entity_id',           new.entity_id,
        'name',                new.name,
        'format',              new.format,
        'mission',             new.mission,
        'island',              new.island,
        'municipality',        new.municipality,
        'location_text',       new.location_text,
        'contributor_email',   new.contributor_email,
        'contributor_creator', new.contributor_creator,
        'verification_status', new.verification_status
      )
    )
  );

  return new;
exception when others then
  -- Un fallo del aviso nunca debe impedir la inscripción.
  raise warning 'notify_verifiers_on_insert: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_verifiers_on_insert() from public;

drop trigger if exists entities_notify_verifiers on public.entities;
create trigger entities_notify_verifiers
  after insert on public.entities
  for each row execute function public.notify_verifiers_on_insert();
