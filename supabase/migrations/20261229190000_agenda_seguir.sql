-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Seguir una actividad por Telegram
-- =====================================================================
-- Cualquiera la sigue pulsando «Iniciar» en el bot de Telegram. Quien la organiza o el equipo escriben novedades:
--   body   público: sale en la actividad y en el mensaje
--   extra  solo en el mensaje a quienes la siguen; ninguna vista pública lo lee
-- Cancelar, aplazar, reanudar o poner fecha nueva también avisa. Todo lo de
-- cada aviso va en un solo mensaje. Quién la sigue no lo ve nadie desde la web: quien
-- organiza y el equipo ven cuántas personas siguen la actividad.
-- Los envía la función `event-follow`.

create table public.activity_follows (
  id           bigint generated always as identity primary key,
  activity_id  bigint not null references public.activities (id) on delete cascade,
  chat_id      bigint not null,                 -- chat privado con el bot; nada más de quien es
  created_at   timestamptz not null default now(),
  last_update  bigint not null default 0,       -- último aviso enviado, para no repetirlo
  last_message bigint,                          -- su último mensaje de Telegram: el siguiente le responde
  unique (activity_id, chat_id)
);
create index activity_follows_chat_idx on public.activity_follows (chat_id);

create table public.activity_updates (
  id          bigint generated always as identity primary key,
  activity_id bigint not null references public.activities (id) on delete cascade,
  kind        text not null check (kind in ('news', 'cancelled', 'postponed', 'resumed', 'dated')),
  body        text check (length(body) <= 1000),
  extra       text check (length(extra) <= 1000),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,                      -- alguien lo está enviando
  sent_at     timestamptz,
  recipients  int,
  check (kind <> 'news' or body is not null)
);
create index activity_updates_activity_idx on public.activity_updates (activity_id, created_at desc);
create index activity_updates_pending_idx on public.activity_updates (id) where sent_at is null;

alter table public.activity_follows enable row level security;
alter table public.activity_updates enable row level security;
revoke all on public.activity_follows, public.activity_updates from anon, authenticated;
grant all on public.activity_follows, public.activity_updates to service_role;

create view public.public_activity_updates
with (security_barrier = true)
as
select u.id, u.activity_id, u.body, u.created_at
from public.activity_updates u
where u.kind = 'news' and u.activity_id in (select p.id from public.public_activities p);
revoke all on public.public_activity_updates from anon, authenticated;
grant select on public.public_activity_updates to anon, authenticated;


-- Hasta cuándo se guarda quién la sigue: un mes después de la actividad. Las
-- aplazadas esperan su fecha nueva hasta seis meses.
create function public.activity_follow_until(a public.activities)
returns date
language sql
stable
set search_path = ''
as $$ select case when a.notice = 'postponed' then least(public.activity_end(a), date '9999-01-01') + 180
              else least(public.activity_end(a), date '9999-01-01') + 30 end $$;
revoke all on function public.activity_follow_until(public.activities) from public, anon, authenticated;

-- El nombre del bot, cuando ya puede contestar (event-follow, setup). Sin él,
-- la web no ofrece seguir por Telegram.
alter table public.settings add column follow_bot text;
create function public.follow_bot()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select follow_bot from public.settings where id $$;
revoke all on function public.follow_bot() from public;
grant execute on function public.follow_bot() to anon, authenticated;


-- ---------------------------------------------------------------------
-- Envío
-- ---------------------------------------------------------------------
-- Al momento y, si falla, cada 5 minutos durante dos días.

create function public.call_event_follow()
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
  perform net.http_post(
    url     := regexp_replace(fn_url, '/notify-verifiers/?$', '/event-follow'),
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := '{"action":"send"}'::jsonb,
    timeout_milliseconds := 60000);
end;
$$;

-- Lo que toca cada 5 minutos: borrar lo que ya no hace falta y reintentar.
create function public.tend_event_follows()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.activity_follows f using public.activities a
    where a.id = f.activity_id and public.activity_follow_until(a) < public.canary_today();
  update public.activity_updates u set extra = null from public.activities a
    where a.id = u.activity_id and u.extra is not null and public.activity_follow_until(a) < public.canary_today();
  if exists (select 1 from public.activity_updates
              where sent_at is null and created_at > now() - interval '2 days'
                and (claimed_at is null or claimed_at < now() - interval '10 minutes')) then
    perform public.call_event_follow();
  end if;
end;
$$;

-- Aparta el siguiente aviso, para que dos envíos a la vez no lo repitan.
create function public.claim_activity_update()
returns setof public.activity_updates
language sql
security definer
set search_path = ''
as $$
  update public.activity_updates set claimed_at = now()
  where id = (select u.id from public.activity_updates u
              where u.sent_at is null and u.created_at > now() - interval '2 days'
                and (u.claimed_at is null or u.claimed_at < now() - interval '10 minutes')
              order by u.id limit 1 for update skip locked)
  returning *;
$$;

create function public.activity_followers(p_id bigint)
returns int
language sql
stable
security definer
set search_path = ''
as $$ select count(*)::int from public.activity_follows where activity_id = p_id $$;

-- Sin nadie que la siga no hay nada que enviar.
create function public.start_activity_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.activity_followers(new.activity_id) = 0 then
    new.sent_at := now();
    new.recipients := 0;
  else
    perform public.call_event_follow();        -- sale al terminar la transacción
  end if;
  return new;
end;
$$;
create trigger activity_updates_start
  before insert on public.activity_updates
  for each row execute function public.start_activity_update();

-- Los avisos de la actividad, vengan de donde vengan.
create function public.record_activity_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.activity_followers(new.id) > 0 then
    insert into public.activity_updates (activity_id, kind, body, created_by)
    values (new.id, case when new.notice is not null then new.notice
                         when old.notice = 'postponed' and (new.starts_on, new.starts_at) is distinct from (old.starts_on, old.starts_at) then 'dated'
                         else 'resumed' end, new.notice_text, auth.uid());
  end if;
  return null;
end;
$$;
create trigger activities_record_notice
  after update on public.activities
  for each row when (new.status = 'published'
    and (old.notice is distinct from new.notice or old.notice_text is distinct from new.notice_text))
  execute function public.record_activity_notice();

revoke all on function public.call_event_follow(), public.tend_event_follows(), public.claim_activity_update(),
  public.activity_followers(bigint), public.start_activity_update(), public.record_activity_notice() from public, anon, authenticated;
grant execute on function public.claim_activity_update() to service_role;


-- ---------------------------------------------------------------------
-- Quien organiza y el equipo
-- ---------------------------------------------------------------------

-- La actividad, si quien llama puede llevarla.
create function public.managed_activity(p_id bigint)
returns setof public.activities
language sql
stable
security definer
set search_path = ''
as $$
  select a.* from public.activities a
  where a.id = p_id and (public.can_manage_agenda() or exists (
    select 1 from public.items i
    where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email()));
$$;

-- Texto con saltos de línea, sin otros caracteres de control.
create function public.clean_note(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(btrim(regexp_replace(regexp_replace(replace(coalesce(p, ''), E'\r', ''),
    '[\x01-\x09\x0b-\x1f\x7f]+', ' ', 'g'), '\n{3,}', E'\n\n', 'g'), E' \n'), '');
$$;

create function public.add_activity_update(p_id bigint, p_body text, p_extra text default null)
returns int                                     -- cuántas personas la reciben
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a public.activities%rowtype;
  b text := public.clean_note(p_body);
  e text := public.clean_note(p_extra);
begin
  select * into a from public.managed_activity(p_id);
  if a.id is null then raise exception 'Esa actividad ya no está' using errcode = 'P0001'; end if;
  perform 1 from public.activities where id = a.id for update;
  if not exists (select 1 from public.public_activities p where p.id = a.id) then
    raise exception 'La actividad no se ve en la agenda, así que no se pueden mandar novedades' using errcode = 'P0001';
  end if;
  if public.activity_follow_until(a) < public.canary_today() then
    raise exception 'La actividad terminó hace tiempo y ya no se pueden mandar novedades' using errcode = 'P0001';
  end if;
  if b is null then raise exception 'Escribe la novedad' using errcode = '22023'; end if;
  if length(b) > 1000 or length(e) > 1000 then
    raise exception 'El texto es demasiado largo: como mucho, 1000 letras' using errcode = '22023';
  end if;
  if (select count(*) from public.activity_updates
       where activity_id = a.id and kind = 'news' and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Ya hay cinco novedades de esta actividad hoy. Sigue mañana.' using errcode = 'P0001';
  end if;
  insert into public.activity_updates (activity_id, kind, body, extra, created_by)
  values (a.id, 'news', b, e, auth.uid());
  return public.activity_followers(a.id);
end;
$$;

-- La quita de la agenda. Los mensajes que ya salieron no se pueden recoger.
create function public.delete_activity_update(p_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from public.activity_updates u
  where u.id = p_id and u.kind = 'news' and exists (select 1 from public.managed_activity(u.activity_id));
  return found;
end;
$$;

-- → [{ id, followers, updates: [{ id, body, extra, created_at, sent, recipients }] }]
create function public.activity_follow_info()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'followers', public.activity_followers(a.id),
    'updates', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'body', u.body, 'extra', u.extra,
        'created_at', u.created_at, 'sent', u.sent_at is not null, 'recipients', u.recipients) order by u.id desc), '[]'::jsonb)
      from public.activity_updates u where u.activity_id = a.id and u.kind = 'news'))), '[]'::jsonb)
  from public.activities a
  where public.activity_follow_until(a) >= public.canary_today()
    and (public.can_manage_agenda() or exists (select 1 from public.items i
      where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email()));
$$;

-- Como antes, con p_extra: lo que reciben solo quienes la siguen.
drop function public.set_activity_notice(bigint, text, text, text);
create function public.set_activity_notice(
  p_id bigint, p_notice text, p_text text default null, p_img text default null, p_extra text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a     public.activities%rowtype;
  owner boolean;
  seen  bigint;
  e     text := public.clean_note(p_extra);
  txt   text := nullif(btrim(regexp_replace(coalesce(p_text, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '');
begin
  select * into a from public.activities where id = p_id for update;
  owner := exists (select 1 from public.items i
    where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email());
  -- Lo mismo si no existe que si es de otra persona.
  if a.id is null or not (owner or public.can_manage_agenda()) then return false; end if;
  if p_notice not in ('cancelled', 'postponed') then raise exception 'Aviso desconocido' using errcode = '22023'; end if;
  if length(txt) > 140 then raise exception 'El motivo es demasiado largo: como mucho, 140 letras' using errcode = '22023'; end if;
  if length(e) > 1000 then raise exception 'El texto es demasiado largo: como mucho, 1000 letras' using errcode = '22023'; end if;
  if p_img is not null and (p_img !~ '^actividades/[A-Z0-9-]{4,32}/[0-9a-f-]{36}\.(webp|jpg|png)$'
     or split_part(p_img, '/', 2) <> coalesce(a.item_id, 'SIN-FICHA')) then
    raise exception 'La imagen no es válida' using errcode = '22023';
  end if;
  select coalesce(max(id), 0) into seen from public.activity_updates where activity_id = a.id;
  update public.activities set notice = p_notice, notice_text = txt, notice_img = p_img,
    reviewed_by = case when owner then reviewed_by else auth.uid() end,
    reviewed_at = case when owner then reviewed_at else now() end
  where id = a.id;
  if e is not null and p_notice is not null and a.status = 'published' and public.activity_followers(a.id) > 0 then
    -- En el mismo mensaje que el aviso; si el aviso ya estaba igual, en uno propio.
    update public.activity_updates set extra = e where activity_id = a.id and id > seen;
    if not found then
      insert into public.activity_updates (activity_id, kind, body, extra, created_by)
      values (a.id, p_notice, txt, e, auth.uid());
    end if;
  end if;
  return true;
end;
$$;

revoke all on function public.managed_activity(bigint), public.clean_note(text) from public, anon, authenticated;
revoke all on function public.add_activity_update(bigint, text, text), public.delete_activity_update(bigint),
  public.activity_follow_info(), public.set_activity_notice(bigint, text, text, text, text) from public, anon;
grant execute on function public.add_activity_update(bigint, text, text), public.delete_activity_update(bigint),
  public.activity_follow_info(), public.set_activity_notice(bigint, text, text, text, text) to authenticated;

do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('agenda-seguir', '*/5 * * * *', 'select public.tend_event_follows()');
exception when others then
  -- Sin pg_cron se envía igual al momento; no hay reintentos ni limpieza.
  raise warning 'agenda-seguir: %', sqlerrm;
end;
$$;
