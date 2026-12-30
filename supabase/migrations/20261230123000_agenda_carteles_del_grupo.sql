-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Carteles que llegan al grupo de Telegram
-- =====================================================================
-- Cuando alguien pone un cartel en el grupo de la agenda, el bot lo lee y lo
-- deja pendiente en el panel. Si el equipo lo publica, la actividad sale en el
-- grupo con «Vía» quien lo mandó y después se quita el mensaje original.
-- De esa persona se guarda solo su usuario o su nombre de Telegram, y del
-- cartel, la referencia para pedírselo a Telegram, no la imagen.

create table public.agenda_tips (
  id          bigint generated always as identity primary key,
  chat_id     text not null,
  message_id  bigint not null,
  more_ids    bigint[] not null default '{}',   -- otras fotos del mismo envío, o el mismo cartel repetido
  media_group text,
  file_id     text not null,
  file_unique text not null,
  via         text check (length(via) <= 130),  -- null: alguien de la administración, en anónimo
  draft       jsonb,                            -- lo leído del cartel
  reply_id    bigint,                           -- la respuesta del bot
  status      text not null default 'reading' check (status in ('reading', 'pending', 'published')),
  activity_id bigint references public.activities (id) on delete cascade,
  cleaned_at  timestamptz,                      -- cuándo se quitó el original
  created_at  timestamptz not null default now(),
  unique (chat_id, message_id)
);
create index agenda_tips_activity_idx on public.agenda_tips (activity_id);
alter table public.agenda_tips enable row level security;
revoke all on public.agenda_tips from anon, authenticated;
grant all on public.agenda_tips to service_role;

-- Las lecturas del grupo cuentan aparte, sin persona.
alter table public.event_drafts alter column user_id drop not null;

-- Aparta un cartel para leerlo. null: ya estaba, o hoy ya se han leído 100.
create function public.claim_agenda_tip(p_chat text, p_message bigint, p_group text, p_file text, p_unique text, p_via text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  t      public.agenda_tips%rowtype;
  new_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('agenda-tip'));
  -- Si una lectura se quedó a medias, se puede volver a mandar.
  delete from public.agenda_tips where status = 'reading' and created_at < now() - interval '10 minutes';
  select * into t from public.agenda_tips
   where chat_id = p_chat and (message_id = p_message or p_message = any (more_ids) or media_group = p_group or file_unique = p_unique)
   order by id desc limit 1;
  if found then
    if t.cleaned_at is null and t.message_id <> p_message and not p_message = any (t.more_ids) then
      update public.agenda_tips set more_ids = more_ids || p_message where id = t.id;
    end if;
    return null;
  end if;
  delete from public.event_drafts where created_at < now() - interval '1 day';
  if (select count(*) from public.event_drafts where user_id is null) >= 100 then return null; end if;
  insert into public.event_drafts (user_id, team) values (null, true);
  insert into public.agenda_tips (chat_id, message_id, media_group, file_id, file_unique, via)
  values (p_chat, p_message, p_group, p_file, p_unique, left(nullif(btrim(p_via), ''), 130)) returning id into new_id;
  return new_id;
end;
$$;
revoke all on function public.claim_agenda_tip(text, bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_agenda_tip(text, bigint, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------
-- El panel
-- ---------------------------------------------------------------------

create function public.team_agenda_tips()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_manage_agenda() then
    raise exception 'Solo el equipo puede hacer esto' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'via', via, 'draft', draft, 'created_at', created_at) order by id), '[]'::jsonb)
    from public.agenda_tips where status = 'pending');
end;
$$;

create function public.team_publish_tip(p_id bigint, payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare made jsonb;
begin
  if not public.can_manage_agenda() then
    raise exception 'Solo el equipo puede hacer esto' using errcode = '42501';
  end if;
  perform 1 from public.agenda_tips where id = p_id and status = 'pending' for update;
  if not found then
    raise exception 'Ese cartel ya lo ha revisado otra persona' using errcode = 'P0001';
  end if;
  made := public.team_add_activity(payload);
  update public.agenda_tips set status = 'published', activity_id = (made ->> 'id')::bigint, draft = null where id = p_id;
  return made;
end;
$$;

-- Descartarlo no toca nada en el grupo.
create function public.team_drop_tip(p_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.can_manage_agenda() then
    raise exception 'Solo el equipo puede hacer esto' using errcode = '42501';
  end if;
  delete from public.agenda_tips where id = p_id and status = 'pending';
end;
$$;

revoke all on function public.team_agenda_tips(), public.team_publish_tip(bigint, jsonb), public.team_drop_tip(bigint) from public, anon;
grant execute on function public.team_agenda_tips(), public.team_publish_tip(bigint, jsonb), public.team_drop_tip(bigint) to authenticated;

-- ---------------------------------------------------------------------
-- Limpieza: como antes, más los carteles que ya no hacen falta
-- ---------------------------------------------------------------------

create or replace function public.tend_event_follows()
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
  -- Los que nadie revisó: cuando pasa su fecha o al mes. Los publicados, un mes después de la actividad.
  delete from public.agenda_tips where status <> 'published' and (created_at < now() - interval '30 days'
    or coalesce(draft ->> 'ends_on', draft ->> 'starts_on') < public.canary_today()::text);
  delete from public.agenda_tips t using public.activities a
    where a.id = t.activity_id and coalesce(a.ends_on, a.starts_on) < public.canary_today() - 31 and not a.open_ended;
  if exists (select 1 from public.activity_updates
              where sent_at is null and created_at > now() - interval '2 days'
                and (claimed_at is null or claimed_at < now() - interval '10 minutes'))
     or exists (select 1 from public.due_follow_asks()) then
    perform public.call_event_follow();
  end if;
end;
$$;
