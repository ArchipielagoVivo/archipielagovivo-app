-- =====================================================================
-- Difusión al verificar una ficha
-- =====================================================================
-- Cuando una entidad pasa a verification_status = 'verified' por primera
-- vez se crean dos anuncios en public.announcements:
--
--   channel = 'newsletter' → entra en el próximo resumen del correo
--                            periódico (borrador de campaña en Brevo).
--   channel = 'social'     → publicación de bienvenida en redes, en
--                            borrador hasta que el equipo la aprueba.
--   channel = 'whatsapp'   → mensaje de bienvenida listo para copiar en la
--                            comunidad de WhatsApp (no hay API para publicar).
--
-- La Edge Function `announce` (cron) publica las aprobadas cuya hora
-- ha llegado y prepara el borrador del correo.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Ajustes de difusión (fila única de public.settings)
-- ---------------------------------------------------------------------

alter table public.settings
  add column if not exists public_map_url        text,         -- p. ej. https://archipielagovivo.org/map/
  add column if not exists social_post_hour      int not null default 10
    check (social_post_hour between 0 and 23),                 -- hora local de publicación
  add column if not exists social_timezone       text not null default 'Atlantic/Canary',
  add column if not exists social_welcome_template text not null default
    E'🌱 Damos la bienvenida a {name} al mapa{place_suffix}.\n\n{mission}\n\nConoce su ficha: {map_url}',
  add column if not exists social_mentions_per_comment int not null default 10
    check (social_mentions_per_comment between 1 and 20),
  add column if not exists newsletter_interval_days int not null default 14
    check (newsletter_interval_days between 1 and 90),          -- correo cada dos semanas
  add column if not exists newsletter_list_ids    int[] not null default '{}',  -- listas de Brevo
  add column if not exists newsletter_last_sent_at timestamptz,
  add column if not exists whatsapp_invite_url    text;         -- enlace de la comunidad


-- ---------------------------------------------------------------------
-- Cola de anuncios
-- ---------------------------------------------------------------------

create table if not exists public.announcements (
  id             bigint generated always as identity primary key,
  entity_id      text not null references public.entities (entity_id) on delete cascade,
  channel        text not null check (channel in ('newsletter', 'social', 'whatsapp')),
  status         text not null default 'draft'
                 check (status in ('draft', 'approved', 'published', 'skipped', 'failed')),
  scheduled_for  timestamptz,
  body           text,                      -- texto principal (editable en el panel)
  results        jsonb not null default '{}'::jsonb,  -- ids/urls por red, o campaña de correo
  error          text,
  approved_by    uuid references auth.users (id) on delete set null,
  approved_at    timestamptz,
  published_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (entity_id, channel)
);

create index if not exists announcements_queue_idx
  on public.announcements (channel, status, scheduled_for);

alter table public.announcements enable row level security;

drop policy if exists announcements_staff on public.announcements;
create policy announcements_staff on public.announcements
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.announcements_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if new.status = 'approved' and old.status is distinct from 'approved' then
    new.approved_at := coalesce(new.approved_at, now());
    new.approved_by := coalesce(new.approved_by, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists announcements_touch on public.announcements;
create trigger announcements_touch
  before update on public.announcements
  for each row execute function public.announcements_touch();


-- ---------------------------------------------------------------------
-- Redes: normalizar perfiles para mencionarlos
-- ---------------------------------------------------------------------
-- Devuelve el usuario sin @ ni URL, o null si no se reconoce.
--   'https://www.instagram.com/foo/' → 'foo'
--   '@foo'                            → 'foo'
--   'https://bsky.app/profile/a.bsky.social' → 'a.bsky.social'
--   'https://mastodon.art/@foo'       → 'foo@mastodon.art'

create or replace function public.social_handle(network text, raw text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := btrim(coalesce(raw, ''));
  m text[];
begin
  if v = '' then
    return null;
  end if;

  if network = 'mastodon' or network = 'pixelfed' then
    m := regexp_match(v, '^https?://([^/]+)/@?([A-Za-z0-9_.]+)');
    if m is not null then
      return m[2] || '@' || lower(m[1]);
    end if;
    m := regexp_match(v, '^@?([A-Za-z0-9_.]+)@([A-Za-z0-9.-]+)$');
    if m is not null then
      return m[1] || '@' || lower(m[2]);
    end if;
    return null;
  end if;

  if network = 'bsky' then
    m := regexp_match(v, 'bsky\.app/profile/([A-Za-z0-9.:-]+)');
    if m is not null then
      return lower(m[1]);
    end if;
    m := regexp_match(v, '^@?([A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+)$');
    return case when m is null then null else lower(m[1]) end;
  end if;

  -- instagram, x, threads, tiktok, telegram (t.me/usuario)
  m := regexp_match(v, '^https?://(www\.)?[^/]+/@?([A-Za-z0-9_.]+)');
  if m is not null then
    return m[2];
  end if;
  m := regexp_match(v, '^@?([A-Za-z0-9_.]+)$');
  return case when m is null then null else m[1] end;
end;
$$;


-- Perfiles a mencionar en una red: todas las fichas públicas verificadas
-- que han dado su perfil (y no lo han marcado como privado), salvo una.
create or replace function public.social_mentions(network text, exclude_entity text default null)
returns table (entity_id text, name text, handle text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.entity_id, p.name, h.handle
  from public.public_entities p
  cross join lateral (
    select public.social_handle(
      network,
      case network
        when 'instagram' then p.instagram
        when 'x'         then p.x
        when 'bsky'      then p.bsky
        when 'mastodon'  then p.mastodon
        when 'threads'   then p.threads
        when 'tiktok'    then p.tiktok
        when 'pixelfed'  then p.pixelfed
        when 'telegram'  then p.telegram
      end
    ) as handle
  ) h
  where p.verification_status = 'verified'
    and h.handle is not null
    and p.entity_id is distinct from exclude_entity
  order by p.name;
$$;

revoke all on function public.social_mentions(text, text) from public, anon;
grant execute on function public.social_mentions(text, text) to authenticated, service_role;


-- ---------------------------------------------------------------------
-- Texto de bienvenida
-- ---------------------------------------------------------------------

create or replace function public.build_welcome_text(e public.entities)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  s     public.settings%rowtype;
  place text;
  url   text;
  txt   text;
begin
  select * into s from public.settings;

  place := nullif(concat_ws(', ',
    case when 'location' = any (e.private_fields) then null else e.municipality end,
    e.island), '');

  url := case
    when s.public_map_url is null then ''
    else rtrim(s.public_map_url, '/') || '/?entity=' || e.entity_id
  end;

  txt := s.social_welcome_template;
  txt := replace(txt, '{name}', coalesce(e.name, ''));
  txt := replace(txt, '{place_suffix}', case when place is null then '' else ' (' || place || ')' end);
  txt := replace(txt, '{place}', coalesce(place, ''));
  txt := replace(txt, '{format}',
    case when 'format' = any (e.private_fields) then '' else coalesce(e.format, '') end);
  txt := replace(txt, '{mission}',
    case when 'mission' = any (e.private_fields) then '' else coalesce(e.mission, '') end);
  txt := replace(txt, '{map_url}', url);

  -- Limpia líneas vacías repetidas si falta algún dato.
  txt := regexp_replace(txt, E'\\n{3,}', E'\n\n', 'g');
  return btrim(txt);
end;
$$;


-- Próxima hora de publicación: hoy a social_post_hour si aún no ha pasado,
-- si no mañana a esa hora (hora local de la instancia).
create or replace function public.next_social_slot()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  with s as (select social_post_hour, social_timezone from public.settings),
  t as (
    select
      (date_trunc('day', now() at time zone s.social_timezone)
        + make_interval(hours => s.social_post_hour)) as local_slot,
      s.social_timezone as tz
    from s
  )
  select case
    when (t.local_slot at time zone t.tz) > now() + interval '30 minutes'
      then t.local_slot at time zone t.tz
    else (t.local_slot + interval '1 day') at time zone t.tz
  end
  from t;
$$;


-- ---------------------------------------------------------------------
-- Trigger: al verificar
-- ---------------------------------------------------------------------

create or replace function public.queue_announcements_on_verify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.verification_status = 'verified'
     and old.verification_status is distinct from 'verified'
     and new.status = 'active' then

    -- Sin consentimiento de publicación vigente no se anuncia nada.
    if not exists (
      select 1 from public.consents c
      where c.entity_id = new.entity_id
        and c.purpose = 'publication'
        and c.status = 'granted'
    ) then
      return new;
    end if;

    insert into public.announcements (entity_id, channel, status, body)
    values (new.entity_id, 'newsletter', 'approved', null)
    on conflict (entity_id, channel) do nothing;

    insert into public.announcements (entity_id, channel, status, scheduled_for, body)
    values (new.entity_id, 'social', 'draft', public.next_social_slot(),
            public.build_welcome_text(new))
    on conflict (entity_id, channel) do nothing;

    insert into public.announcements (entity_id, channel, status, body)
    values (new.entity_id, 'whatsapp', 'draft', public.build_welcome_text(new))
    on conflict (entity_id, channel) do nothing;
  end if;

  return new;
end;
$$;

revoke all on function public.queue_announcements_on_verify() from public;

drop trigger if exists entities_queue_announcements on public.entities;
create trigger entities_queue_announcements
  after update of verification_status on public.entities
  for each row execute function public.queue_announcements_on_verify();


-- ---------------------------------------------------------------------
-- Si una ficha se oculta o rechaza, se cancelan sus anuncios pendientes.
-- ---------------------------------------------------------------------

create or replace function public.skip_announcements_on_hide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status <> 'active' or new.verification_status = 'rejected' then
    update public.announcements
       set status = 'skipped', error = 'Ficha oculta o rechazada'
     where entity_id = new.entity_id
       and status in ('draft', 'approved');
  end if;
  return new;
end;
$$;

revoke all on function public.skip_announcements_on_hide() from public;

drop trigger if exists entities_skip_announcements on public.entities;
create trigger entities_skip_announcements
  after update of status, verification_status on public.entities
  for each row execute function public.skip_announcements_on_hide();
