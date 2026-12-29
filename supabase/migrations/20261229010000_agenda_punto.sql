-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Punto en el mapa
-- La actividad puede llevar el sitio exacto donde será (opcional y público).
-- Se marca en el mapa o en el formulario de mi-ficha/.
-- =====================================================================

alter table public.activities
  add column lat double precision,
  add column lon double precision,
  add constraint activities_point_check check (
    (lat is null) = (lon is null) and lat between -90 and 90 and lon between -180 and 180);

create or replace view public.public_activities
with (security_barrier = true)
as
select a.id, a.item_id, p.name as item_name, p.img as item_img,
       a.title, a.description, a.topic,
       a.starts_on, a.starts_at, coalesce(a.ends_on, a.starts_on) as ends_on, a.ends_at,
       a.mode, l.area, l.locality, l.layer, a.address, a.join_url,
       a.cost, a.price, a.url, a.contact, a.img, a.cancelled, a.updated_at,
       a.lat, a.lon
from public.activities a
join public.public_items p on p.id = a.item_id
cross join public.settings s
left join public.locations l on l.id = a.location_id
where a.status = 'published'
  and p.verification_status = 'verified'
  and p.type = any (s.activity_types);

create or replace function public.activity_content(a public.activities)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'title', a.title, 'description', a.description, 'topic', a.topic,
    'starts_on', a.starts_on, 'starts_at', to_char(a.starts_at, 'HH24:MI'),
    'ends_on', a.ends_on, 'ends_at', to_char(a.ends_at, 'HH24:MI'),
    'mode', a.mode,
    'location', (select l.label from public.locations l where l.id = a.location_id),
    'address', a.address, 'lat', a.lat, 'lon', a.lon,
    'join_url', a.join_url, 'cost', a.cost, 'price', a.price,
    'url', a.url, 'contact', a.contact, 'img', a.img);
$$;

-- La revisión de los demás datos sigue igual; aquí se añade el punto.
alter function public.clean_activity(text, jsonb) rename to clean_activity_fields;

create function public.clean_activity(p_item text, p jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  c   jsonb := public.clean_activity_fields(p_item, p);
  lat double precision;
  lon double precision;
begin
  if c ->> 'mode' = 'online' then return c; end if;
  begin
    lat := round((nullif(p ->> 'lat', ''))::numeric, 5);
    lon := round((nullif(p ->> 'lon', ''))::numeric, 5);
  exception when others then
    raise exception 'El punto del mapa no es válido' using errcode = '22023';
  end;
  if (lat is null) <> (lon is null) or lat not between -90 and 90 or lon not between -180 and 180 then
    raise exception 'El punto del mapa no es válido' using errcode = '22023';
  end if;
  return c || jsonb_build_object('lat', lat, 'lon', lon);
end;
$$;

create or replace function public.write_activity(p_id bigint, c jsonb)
returns void
language sql
volatile
set search_path = ''
as $$
  update public.activities set
    title = c ->> 'title', description = c ->> 'description', topic = c ->> 'topic',
    starts_on = (c ->> 'starts_on')::date, starts_at = (c ->> 'starts_at')::time,
    ends_on = (c ->> 'ends_on')::date, ends_at = (c ->> 'ends_at')::time,
    mode = c ->> 'mode',
    location_id = (select l.id from public.locations l where l.label = c ->> 'location'),
    address = c ->> 'address', join_url = c ->> 'join_url',
    lat = (c ->> 'lat')::double precision, lon = (c ->> 'lon')::double precision,
    cost = c ->> 'cost', price = c ->> 'price', url = c ->> 'url',
    contact = c ->> 'contact', img = c ->> 'img'
  where id = p_id;
$$;

revoke all on function public.clean_activity(text, jsonb) from public, anon, authenticated;
