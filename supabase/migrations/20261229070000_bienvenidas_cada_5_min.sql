-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Bienvenidas a su hora
--
-- El horario de GitHub que lanzaba «Difusión» se retrasa horas. Como la
-- agenda, las bienvenidas se lanzan ahora desde la base de datos cada 5
-- minutos (pg_cron), solo si hay alguna aprobada cuya hora ya llegó. Se
-- llama a announce?only=social: el boletín no se toca.
--
-- Para que nada salga dos veces aunque coincidan el cron, GitHub y
-- «Publicar ahora», cada bienvenida se aparta antes de publicarla
-- (claim_social_announcement): bajo un candado, comprueba los minutos
-- desde la última y marca published_at. Si la publicación falla, la
-- función announce lo deja otra vez en null.
-- =====================================================================

create or replace function public.claim_social_announcement(min_gap_minutes int default 15)
returns setof public.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.announcements;
begin
  perform pg_advisory_xact_lock(hashtext('announce-social'));

  if exists (select 1 from public.announcements
              where channel = 'social' and status in ('approved', 'published')
                and published_at > now() - make_interval(mins => greatest(min_gap_minutes, 0))) then
    return;
  end if;

  select * into a from public.announcements
   where channel = 'social' and status = 'approved'
     -- apartada hace más de 30 min sin terminar: la función se cortó
     and (published_at is null or published_at < now() - interval '30 minutes')
     and scheduled_for <= now()
   order by scheduled_for
   limit 1
   for update skip locked;
  if not found then return; end if;

  update public.announcements set published_at = now() where id = a.id returning * into a;
  return next a;
end;
$$;

revoke all on function public.claim_social_announcement(int) from public, anon, authenticated;
grant execute on function public.claim_social_announcement(int) to service_role;


create or replace function public.call_social()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  fn_url    text;
  fn_secret text;
begin
  if not exists (select 1 from public.announcements
                  where channel = 'social' and status = 'approved'
                    and (published_at is null or published_at < now() - interval '30 minutes')
                    and scheduled_for <= now()) then
    return;
  end if;
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'notify_verifiers_url';
  select decrypted_secret into fn_secret from vault.decrypted_secrets where name = 'notify_verifiers_secret';
  if fn_url is null or fn_secret is null then return; end if;
  perform net.http_post(
    url     := regexp_replace(fn_url, '/notify-verifiers/?$', '/announce?only=social'),
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000);
end;
$$;
revoke all on function public.call_social() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('bienvenidas', '*/5 * * * *', 'select public.call_social()');
exception when others then
  -- Sin pg_cron sigue el horario de GitHub y «Publicar ahora».
  raise warning 'bienvenidas: %', sqlerrm;
end;
$$;
