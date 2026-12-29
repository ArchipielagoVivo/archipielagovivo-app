-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Qué tal fue
-- =====================================================================
-- Al día siguiente de terminar una actividad, el bot pregunta a quienes la
-- seguían si fueron; si fueron, de 1 a 5 estrellas y un comentario opcional.
-- Es privado: lo ven quien organiza y el equipo, sin saber de quién es cada
-- respuesta. Nada de esto está en una vista pública.

alter table public.activity_follows
  add column asked_at        timestamptz,       -- cuándo se le preguntó
  add column comment_message bigint;            -- respondiendo a este mensaje deja el comentario

create table public.activity_feedback (
  id          bigint generated always as identity primary key,
  activity_id bigint not null references public.activities (id) on delete cascade,
  -- Solo para poder cambiar la respuesta. Al borrarse quién la seguía, queda anónima.
  follow_id   bigint unique references public.activity_follows (id) on delete set null,
  attended    boolean not null,
  stars       smallint check (stars between 1 and 5),
  comment     text check (length(comment) <= 1000),
  check (attended or (stars is null and comment is null))
);
create index activity_feedback_activity_idx on public.activity_feedback (activity_id);
alter table public.activity_feedback enable row level security;
revoke all on public.activity_feedback from anon, authenticated;
grant all on public.activity_feedback to service_role;

-- A quién toca preguntar: desde las 10 de la mañana del día siguiente y durante
-- una semana. Ni canceladas, ni aplazadas, ni las que no tienen fin.
create function public.due_follow_asks()
returns setof public.activity_follows
language sql
stable
security definer
set search_path = ''
as $$
  select f.* from public.activity_follows f
  join public.public_activities a on a.id = f.activity_id
  where f.asked_at is null and a.notice is null and not a.open_ended
    and a.ends_on between public.canary_today() - 7 and public.canary_today() - 1
    and (a.ends_on < public.canary_today() - 1 or (now() at time zone 'Atlantic/Canary')::time >= '10:00');
$$;

-- Se apartan antes de preguntar, para no hacerlo dos veces.
create function public.claim_follow_asks(p_limit int)
returns setof public.activity_follows
language sql
security definer
set search_path = ''
as $$
  update public.activity_follows set asked_at = now()
  where id in (select f.id from public.activity_follows f
               where f.id in (select d.id from public.due_follow_asks() d) and f.asked_at is null
               order by f.id limit p_limit for update skip locked)
  returning *;
$$;

-- Lo que contesta. false si ya no la sigue o no se le había preguntado.
create function public.save_activity_feedback(p_activity bigint, p_chat bigint, p_attended boolean, p_stars int default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare f bigint;
begin
  select id into f from public.activity_follows where activity_id = p_activity and chat_id = p_chat and asked_at is not null;
  if f is null then return false; end if;
  insert into public.activity_feedback (activity_id, follow_id, attended, stars)
  values (p_activity, f, p_attended, case when p_attended then p_stars end)
  on conflict (follow_id) do update set attended = excluded.attended,
    stars = case when excluded.attended then coalesce(excluded.stars, activity_feedback.stars) end,
    comment = case when excluded.attended then activity_feedback.comment end;
  return true;
end;
$$;

create function public.save_activity_comment(p_chat bigint, p_message bigint, p_comment text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.activity_feedback b set comment = left(public.clean_note(p_comment), 1000)
  from public.activity_follows f
  where f.id = b.follow_id and b.attended and f.chat_id = p_chat and f.comment_message = p_message;
  return found;
end;
$$;

revoke all on function public.due_follow_asks(), public.claim_follow_asks(int),
  public.save_activity_feedback(bigint, bigint, boolean, int), public.save_activity_comment(bigint, bigint, text) from public, anon, authenticated;
grant execute on function public.claim_follow_asks(int),
  public.save_activity_feedback(bigint, bigint, boolean, int), public.save_activity_comment(bigint, bigint, text) to service_role;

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
  if exists (select 1 from public.activity_updates
              where sent_at is null and created_at > now() - interval '2 days'
                and (claimed_at is null or claimed_at < now() - interval '10 minutes'))
     or exists (select 1 from public.due_follow_asks()) then
    perform public.call_event_follow();
  end if;
end;
$$;

-- Como antes, con `open` (aún se pueden mandar novedades) y `feedback`:
-- { yes, no, rated, average, comments: [texto] }, o null si nadie ha contestado.
create or replace function public.activity_follow_info()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'followers', public.activity_followers(a.id),
    'open', public.activity_follow_until(a) >= public.canary_today(),
    'updates', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'body', u.body, 'extra', u.extra,
        'created_at', u.created_at, 'sent', u.sent_at is not null, 'recipients', u.recipients) order by u.id desc), '[]'::jsonb)
      from public.activity_updates u where u.activity_id = a.id and u.kind = 'news'),
    'feedback', (select case when count(*) > 0 then jsonb_build_object(
        'yes', count(*) filter (where b.attended), 'no', count(*) filter (where not b.attended),
        'rated', count(b.stars), 'average', round(avg(b.stars), 1),
        'comments', coalesce(jsonb_agg(b.comment order by b.id desc) filter (where b.comment is not null), '[]'::jsonb)) end
      from public.activity_feedback b where b.activity_id = a.id))), '[]'::jsonb)
  from public.activities a
  where (public.activity_follow_until(a) >= public.canary_today()
      or exists (select 1 from public.activity_feedback b where b.activity_id = a.id))
    and (public.can_manage_agenda() or exists (select 1 from public.items i
      where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email()));
$$;
