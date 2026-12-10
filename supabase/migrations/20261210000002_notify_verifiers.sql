-- =====================================================================
-- Aviso a verificadores al llegar una inscripción nueva
-- =====================================================================
-- Al insertar un item con verification_status = 'pending' se llama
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
      'table', 'items',
      'record', jsonb_build_object(
        'id',                  new.id,
        'type',                new.type,
        'type_label',          (select t.label from public.item_types t where t.slug = new.type),
        'name',                new.name,
        'summary',             coalesce(new.data ->> 'mission', new.data ->> 'description'),
        'area',                new.area,
        'locality',            new.locality,
        'location_text',       new.location_text,
        'contributor_email',   new.contributor_email,
        'contributor_name',    new.contributor_name,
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

drop trigger if exists items_notify_verifiers on public.items;
create trigger items_notify_verifiers
  after insert on public.items
  for each row execute function public.notify_verifiers_on_insert();
