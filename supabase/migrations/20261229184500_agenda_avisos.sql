-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Cancelada o aplazada, con aviso en la imagen
-- =====================================================================
-- Lo marca quien lleva la ficha o el equipo, y se ve al momento.
--   cancelled  no se hace
--   postponed  no se hace ese día y la fecha nueva no se sabe; al ponerla, el
--              aviso se quita solo
-- `cancelled` pasa a ser «tiene un aviso»: lo siguen usando el boletín, el
-- calendario y las páginas que ya estaban abiertas.
-- notice_img es el cartel con la banda, que prepara el navegador para Telegram.
-- La web dibuja la banda sobre el cartel (AVAgenda.band).

alter table public.activities
  add column notice text check (notice in ('cancelled', 'postponed')),
  add column notice_text text check (length(notice_text) <= 140),
  add column notice_img text;

create function public.sync_activity_notice()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.cancelled is distinct from old.cancelled and new.notice is not distinct from old.notice then
    new.notice := case when new.cancelled then 'cancelled' end;
  end if;
  if old.notice = 'postponed' and new.notice = 'postponed'
     and (new.starts_on, new.starts_at) is distinct from (old.starts_on, old.starts_at) then
    new.notice := null;
  end if;
  if new.notice is null then
    new.notice_text := null;
    new.notice_img := null;
  elsif new.img is distinct from old.img and new.notice_img is not distinct from old.notice_img then
    new.notice_img := null;            -- era el cartel anterior
  end if;
  new.cancelled := new.notice is not null;
  return new;
end;
$$;
revoke all on function public.sync_activity_notice() from public, anon, authenticated;
create trigger activities_sync_notice
  before update on public.activities
  for each row execute function public.sync_activity_notice();

update public.activities set notice = 'cancelled' where cancelled;

create or replace function public.activity_content(a public.activities)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', a.title, 'description', a.description, 'topic', a.topic, 'kind', a.kind,
    'open_ended', a.open_ended,
    'starts_on', a.starts_on, 'starts_at', to_char(a.starts_at, 'HH24:MI'),
    'ends_on', a.ends_on, 'ends_at', to_char(a.ends_at, 'HH24:MI'),
    'mode', a.mode,
    'location', (select l.label from public.locations l where l.id = a.location_id),
    'address', a.address, 'lat', a.lat, 'lon', a.lon,
    'call_link', a.call_link, 'join_url', a.join_url, 'cost', a.cost, 'price', a.price,
    'url', a.url, 'contact', a.contact, 'img', a.img,
    'notice', a.notice, 'notice_text', a.notice_text, 'notice_img', a.notice_img);
$$;

create or replace view public.public_activities
with (security_barrier = true)
as
select a.id, a.item_id, coalesce(p.name, a.organizer) as item_name, p.img as item_img,
       a.title, a.description, a.topic,
       a.starts_on, a.starts_at, public.activity_end(a) as ends_on, a.ends_at,
       a.mode, l.area, l.locality, l.layer, a.address, a.join_url,
       a.cost, a.price, a.url, a.contact, a.img, a.cancelled, a.updated_at,
       a.lat, a.lon, a.call_link, a.open_ended, a.kind, a.path,
       array(select o.path from public.activity_paths o where o.activity_id = a.id and o.path <> a.path order by o.path) as old_paths,
       a.notice, a.notice_text, a.notice_img
from public.activities a
left join public.public_items p on p.id = a.item_id
cross join public.settings s
left join public.locations l on l.id = a.location_id
where a.status = 'published'
  and (a.item_id is null
    or (p.verification_status = 'verified' and p.type = any (s.activity_types)));

create or replace function public.save_activity(p_item text, p_id bigint, payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  mail text := public.session_email();
  it   public.items%rowtype;
  a    public.activities%rowtype;
  c    jsonb;
begin
  select * into it from public.items
  where id = p_item and lower(btrim(contributor_email)) = mail for update;
  -- El mismo mensaje si no existe que si es de otra persona.
  if not found then
    raise exception 'No encontramos esa ficha entre las tuyas' using errcode = '42501';
  end if;
  case public.activity_block(it)
    when 'type' then raise exception 'Las actividades las anuncian las entidades del mapa' using errcode = '42501';
    when 'pending' then raise exception 'Podrás anunciar actividades cuando el equipo verifique la ficha' using errcode = '42501';
    when 'hidden' then raise exception 'Para anunciar actividades, la ficha tiene que verse en el mapa' using errcode = '42501';
    else null;
  end case;

  if p_id is null then
    if (select count(*) from public.activities where item_id = it.id and created_at > now() - interval '1 day') >= 30 then
      raise exception 'Has añadido muchas actividades hoy. Sigue mañana o escríbenos.' using errcode = 'P0001';
    end if;
    c := public.clean_activity(it.id, payload, null, null, false);
    insert into public.activities (item_id, title, topic, starts_on, created_by)
    values (it.id, c ->> 'title', c ->> 'topic', (c ->> 'starts_on')::date, auth.uid())
    returning * into a;
    perform public.write_activity(a.id, c);
  else
    select * into a from public.activities where id = p_id and item_id = it.id for update;
    if not found then
      raise exception 'Esa actividad ya no está' using errcode = 'P0001';
    end if;
    -- A una aplazada se le pone la fecha nueva aunque la primera ya haya pasado.
    c := public.clean_activity(it.id, payload, a.starts_on, case
      when a.notice = 'postponed' and payload ->> 'starts_on' is distinct from a.starts_on::text
      then greatest(public.activity_end(a), public.canary_today()) else public.activity_end(a) end, false);
    perform public.write_activity(a.id, c);
  end if;
  select * into a from public.activities where id = a.id;
  return jsonb_build_object('id', a.id, 'status', a.status);
end;
$$;

-- p_notice null quita el aviso.
create function public.set_activity_notice(p_id bigint, p_notice text, p_text text default null, p_img text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a     public.activities%rowtype;
  owner boolean;
  txt   text := nullif(btrim(regexp_replace(coalesce(p_text, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '');
begin
  select * into a from public.activities where id = p_id for update;
  owner := exists (select 1 from public.items i
    where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email());
  -- Lo mismo si no existe que si es de otra persona.
  if a.id is null or not (owner or public.can_manage_agenda()) then return false; end if;
  if p_notice not in ('cancelled', 'postponed') then raise exception 'Aviso desconocido' using errcode = '22023'; end if;
  if length(txt) > 140 then raise exception 'El motivo es demasiado largo: como mucho, 140 letras' using errcode = '22023'; end if;
  if p_img is not null and (p_img !~ '^actividades/[A-Z0-9-]{4,32}/[0-9a-f-]{36}\.(webp|jpg|png)$'
     or split_part(p_img, '/', 2) <> coalesce(a.item_id, 'SIN-FICHA')) then
    raise exception 'La imagen no es válida' using errcode = '22023';
  end if;
  update public.activities set notice = p_notice, notice_text = txt, notice_img = p_img,
    reviewed_by = case when owner then reviewed_by else auth.uid() end,
    reviewed_at = case when owner then reviewed_at else now() end
  where id = a.id;
  return true;
end;
$$;
revoke all on function public.set_activity_notice(bigint, text, text, text) from public, anon;
grant execute on function public.set_activity_notice(bigint, text, text, text) to authenticated;
