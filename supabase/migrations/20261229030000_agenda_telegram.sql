-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Telegram
-- Qué mensaje del grupo corresponde a cada actividad, para poder corregirlo
-- o retirarlo. Lo lleva la función `announce`; nadie más lo lee ni lo escribe.
-- =====================================================================

create table public.activity_posts (
  activity_id bigint primary key,   -- sin referencia: si la actividad se borra, hay que retirar su mensaje
  chat_id     text not null,
  message_id  bigint,               -- null: apartada para publicarse, sin confirmar
  photo       boolean not null default false,
  img         text,                 -- imagen de la versión publicada
  body        text not null,        -- texto publicado
  facts       jsonb not null,       -- fecha, lugar, modalidad…: si cambian, se avisa
  ends_on     date not null,
  gone        boolean not null default false,  -- alguien borró el mensaje a mano
  posted_at   timestamptz not null default now()
);

create index activity_posts_ends_idx on public.activity_posts (ends_on);
alter table public.activity_posts enable row level security;
revoke all on public.activity_posts from anon, authenticated;
grant all on public.activity_posts to service_role;


-- ---------------------------------------------------------------------
-- Cada 5 minutos
-- ---------------------------------------------------------------------
-- El horario de GitHub Actions se retrasa horas, y una cancelación no puede
-- esperar tanto. Usa la misma dirección y secreto que los avisos por correo.

create function public.call_agenda()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  fn_url    text;
  fn_secret text;
begin
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'notify_verifiers_url';
  select decrypted_secret into fn_secret from vault.decrypted_secrets where name = 'notify_verifiers_secret';
  if fn_url is null or fn_secret is null then return; end if;
  -- Nada que publicar ni que vigilar.
  if not exists (select 1 from public.public_activities where ends_on >= public.canary_today())
     and not exists (select 1 from public.activity_posts where ends_on >= public.canary_today() - 30) then
    return;
  end if;
  perform net.http_post(
    url     := regexp_replace(fn_url, '/notify-verifiers/?$', '/announce?only=agenda'),
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;
revoke all on function public.call_agenda() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  grant usage on schema cron to postgres;
  grant all privileges on all tables in schema cron to postgres;
  perform cron.schedule('agenda-telegram', '*/5 * * * *', 'select public.call_agenda()');
exception when others then
  -- Sin pg_cron, el resto sigue: queda lanzarla a mano desde «Difusión».
  raise warning 'agenda-telegram: %', sqlerrm;
end;
$$;
