-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Videoconferencia, duración, tipo y dirección
--
--   call_link   Online no siempre es una videoconferencia: también lo son una
--               publicación o una convocatoria. none, no hay; later, el
--               enlace se da al apuntarse; public, se ve (join_url).
--   open_ended  Sin fecha de fin: «Desde el 1 de enero». Sigue en marcha
--               hasta que se le ponga una.
--   kind        Qué es (un taller, una herramienta…), aparte del tema. La
--               lista está en config/site.js. Null en las de antes.
-- =====================================================================

alter table public.activities add column call_link text not null default 'none'
  constraint activities_call_link_check check (call_link in ('none', 'later', 'public'));
alter table public.activities add column open_ended boolean not null default false
  constraint activities_open_ended_check check (not open_ended or ends_on is null);
alter table public.activities add column kind text;
update public.activities
   set call_link = case when join_url is null then 'later' else 'public' end
 where mode <> 'in_person';

-- Cuándo se pidió por última vez publicar la web (función announce).
alter table public.settings add column site_requested_at timestamptz;

-- Último día. Las que no tienen fin llevan una fecha lejanísima, para que
-- cuenten como «por venir» en todas partes; el texto lo da open_ended.
create function public.activity_end(a public.activities)
returns date
language sql
immutable
set search_path = ''
as $$ select case when a.open_ended then date '9999-12-31' else coalesce(a.ends_on, a.starts_on) end $$;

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
    'url', a.url, 'contact', a.contact, 'img', a.img);
$$;

-- ---------------------------------------------------------------------
-- La dirección de cada actividad
-- ---------------------------------------------------------------------
--   /agenda/canarias/la-palma/2027-01-15/taller-de-semillas/
-- Las híbridas llevan su isla. Si cambia el título, el día o la isla, cambia la
-- dirección, y la anterior sigue siendo suya y lleva a la nueva. Dos iguales se
-- distinguen con -2, -3…

alter table public.activities add column path text unique;
create table public.activity_paths (
  path        text primary key,
  activity_id bigint not null references public.activities (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index activity_paths_activity_idx on public.activity_paths (activity_id);
alter table public.activity_paths enable row level security;
revoke all on public.activity_paths from anon, authenticated;
grant all on public.activity_paths to service_role;

create function public.set_activity_path(p_id bigint)
returns void
language plpgsql
volatile
set search_path = ''
as $$
declare
  a     public.activities%rowtype;
  base  text;
  try   text;
  n     int := 1;
  owner bigint;
begin
  select * into a from public.activities where id = p_id;
  base := btrim(left(regexp_replace(public.normalize_key(a.title), '[^a-z0-9]+', '-', 'g'), 70), '-');
  base := 'canarias/' || case when a.mode = 'online' then 'online' else coalesce(
      (select nullif(l.layer, 'canarias') from public.locations l where l.id = a.location_id), 'todas-las-islas') end
    || '/' || a.starts_on || '/' || coalesce(nullif(base, ''), 'actividad');
  -- La que ya tiene vale si solo se distingue por el número.
  if a.path = base or (starts_with(a.path, base || '-') and substr(a.path, length(base) + 2) ~ '^[0-9]+$'
     and exists (select 1 from public.activity_paths p where p.path = base and p.activity_id <> a.id)) then
    return;
  end if;
  loop
    try := base || case when n > 1 then '-' || n else '' end;
    insert into public.activity_paths (path, activity_id) values (try, a.id) on conflict do nothing;
    select p.activity_id into owner from public.activity_paths p where p.path = try;
    exit when owner = a.id;
    n := n + 1;
  end loop;
  update public.activities set path = try where id = a.id;
end;
$$;
revoke all on function public.set_activity_path(bigint) from public, anon, authenticated;

create or replace function public.write_activity(p_id bigint, c jsonb)
returns void
language plpgsql
volatile
set search_path = ''
as $$
begin
  update public.activities set
    title = c ->> 'title', description = c ->> 'description', topic = c ->> 'topic',
    kind = c ->> 'kind', open_ended = coalesce((c ->> 'open_ended')::boolean, false),
    starts_on = (c ->> 'starts_on')::date, starts_at = (c ->> 'starts_at')::time,
    ends_on = (c ->> 'ends_on')::date, ends_at = (c ->> 'ends_at')::time,
    mode = c ->> 'mode',
    location_id = (select l.id from public.locations l where l.label = c ->> 'location'),
    address = c ->> 'address', call_link = c ->> 'call_link', join_url = c ->> 'join_url',
    lat = (c ->> 'lat')::double precision, lon = (c ->> 'lon')::double precision,
    cost = c ->> 'cost', price = c ->> 'price', url = c ->> 'url',
    contact = c ->> 'contact', img = c ->> 'img'
  where id = p_id;
  perform public.set_activity_path(p_id);
end;
$$;

select public.set_activity_path(id) from public.activities order by id;

create or replace view public.public_activities
with (security_barrier = true)
as
select a.id, a.item_id, p.name as item_name, p.img as item_img,
       a.title, a.description, a.topic,
       a.starts_on, a.starts_at, public.activity_end(a) as ends_on, a.ends_at,
       a.mode, l.area, l.locality, l.layer, a.address, a.join_url,
       a.cost, a.price, a.url, a.contact, a.img, a.cancelled, a.updated_at,
       a.lat, a.lon, a.call_link, a.open_ended, a.kind, a.path,
       array(select o.path from public.activity_paths o where o.activity_id = a.id and o.path <> a.path order by o.path) as old_paths
from public.activities a
join public.public_items p on p.id = a.item_id
cross join public.settings s
left join public.locations l on l.id = a.location_id
where a.status = 'published'
  and p.verification_status = 'verified'
  and p.type = any (s.activity_types);

-- Revisa lo que llega del formulario y lo devuelve limpio. p_first y p_last
-- son los días que ya tenía (null si es nueva): quien lleva la ficha no puede
-- poner una fecha pasada ni cambiar la de una que ya pasó; el equipo, sí.
create or replace function public.clean_activity(p_item text, p jsonb, p_first date, p_last date, p_team boolean)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  a      public.activities%rowtype;
  field  text;
  txt    text;
begin
  if jsonb_typeof(p) is distinct from 'object' or length(p::text) > 20000 then
    raise exception 'Faltan datos de la actividad' using errcode = '22023';
  end if;
  foreach field in array array['title', 'topic', 'kind', 'mode', 'address', 'join_url', 'call_link', 'cost', 'price', 'url', 'contact', 'img'] loop
    txt := nullif(btrim(regexp_replace(coalesce(p ->> field, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '');
    p := p || jsonb_build_object(field, txt);
  end loop;
  a.title := p ->> 'title';
  a.topic := p ->> 'topic';
  a.kind := p ->> 'kind';
  a.open_ended := coalesce(p ->> 'open_ended', '') = 'true';
  a.mode := coalesce(p ->> 'mode', 'in_person');
  a.address := p ->> 'address';
  a.join_url := p ->> 'join_url';
  -- Sin call_link: un formulario abierto antes de que existiera.
  a.call_link := coalesce(p ->> 'call_link', case when a.join_url is null then 'later' else 'public' end);
  a.cost := coalesce(p ->> 'cost', 'free');
  a.price := p ->> 'price';
  a.url := p ->> 'url';
  a.contact := p ->> 'contact';
  a.img := p ->> 'img';
  a.description := nullif(btrim(replace(coalesce(p ->> 'description', ''), E'\r\n', E'\n'), E' \t\n\r'), '');

  if a.title is null then raise exception 'Falta el nombre de la actividad' using errcode = '22023'; end if;
  if length(a.title) > 120 then raise exception 'El nombre es demasiado largo: como mucho, 120 letras' using errcode = '22023'; end if;
  if a.topic is null or length(a.topic) > 60 then raise exception 'Elige un tema' using errcode = '22023'; end if;
  if length(a.kind) > 60 then raise exception 'Elige un tipo' using errcode = '22023'; end if;
  if length(a.description) > 2000 then raise exception 'La descripción es demasiado larga: como mucho, 2000 letras' using errcode = '22023'; end if;
  foreach txt in array array[a.url, a.join_url] loop
    if txt !~* '^https?://[^\s/]+\.[^\s]+$' or length(txt) > 500 then
      raise exception 'El enlace no es válido: tiene que empezar por https://' using errcode = '22023';
    end if;
  end loop;
  if a.cost not in ('free', 'donation', 'paid') then raise exception 'Elige el coste' using errcode = '22023'; end if;
  if a.cost <> 'paid' then a.price := null;
  elsif a.price is null then raise exception 'Escribe el precio' using errcode = '22023';
  elsif length(a.price) > 80 then raise exception 'El precio es demasiado largo: como mucho, 80 letras' using errcode = '22023';
  end if;
  if length(a.contact) > 200 then raise exception 'El contacto es demasiado largo: como mucho, 200 letras' using errcode = '22023'; end if;
  if a.img is not null and a.img !~ ('^actividades/' || p_item || '/[0-9a-f-]{36}\.(webp|jpg|png)$') then
    raise exception 'La imagen no es válida' using errcode = '22023';
  end if;

  begin
    a.starts_on := nullif(p ->> 'starts_on', '')::date;
    a.ends_on := nullif(p ->> 'ends_on', '')::date;
    a.starts_at := nullif(p ->> 'starts_at', '')::time;
    a.ends_at := nullif(p ->> 'ends_at', '')::time;
  exception when others then
    raise exception 'La fecha o la hora no es válida' using errcode = '22023';
  end;
  if a.starts_on is null then raise exception 'Falta el día' using errcode = '22023'; end if;
  if a.ends_on = a.starts_on or a.open_ended then a.ends_on := null; end if;
  if a.ends_on < a.starts_on then raise exception 'El último día es anterior al primero' using errcode = '22023'; end if;
  if a.starts_at is null then a.ends_at := null; end if;
  if a.ends_on is null and a.ends_at <= a.starts_at then
    raise exception 'La hora de fin es anterior a la de inicio. Si acaba de madrugada, pon también el último día.' using errcode = '22023';
  end if;
  -- A una sin fin se le puede poner un fin que ya haya pasado.
  if not p_team and (a.starts_on, public.activity_end(a)) is distinct from (p_first, p_last)
     and (p_last is distinct from date '9999-12-31' or a.starts_on <> p_first) then
    if p_last < public.canary_today() then
      raise exception 'Esta actividad ya pasó y su fecha no se cambia. Para repetirla, cópiala en otra fecha.' using errcode = '22023';
    elsif public.activity_end(a) < public.canary_today() then
      raise exception 'Esa fecha ya ha pasado' using errcode = '22023';
    end if;
  end if;
  if coalesce(a.ends_on, a.starts_on) > public.canary_today() + 730 then
    raise exception 'Esa fecha queda demasiado lejos: como mucho, dos años' using errcode = '22023';
  end if;

  if a.mode not in ('in_person', 'online', 'hybrid') then raise exception 'Elige si es presencial, online o híbrida' using errcode = '22023'; end if;
  if a.mode = 'in_person' then a.call_link := 'none'; end if;
  if a.call_link not in ('none', 'later', 'public') then raise exception 'Elige si hay videoconferencia' using errcode = '22023'; end if;
  if a.call_link <> 'public' then a.join_url := null;
  elsif a.join_url is null then raise exception 'Falta el enlace de videoconferencia' using errcode = '22023';
  end if;
  if a.call_link = 'later' and coalesce(a.url, a.contact) is null then
    raise exception 'Si el enlace de videoconferencia se da al apuntarse, pon la página web del evento o un contacto' using errcode = '22023';
  end if;
  if a.mode = 'online' then
    a.address := null;
  else
    begin
      a.lat := round(nullif(p ->> 'lat', '')::numeric, 5);
      a.lon := round(nullif(p ->> 'lon', '')::numeric, 5);
    exception when others then
      raise exception 'El punto del mapa no es válido' using errcode = '22023';
    end;
    if (a.lat is null) <> (a.lon is null) or a.lat not between -90 and 90 or a.lon not between -180 and 180 then
      raise exception 'El punto del mapa no es válido' using errcode = '22023';
    end if;
    select l.id into a.location_id from public.locations l
    where l.label_key = public.normalize_key(p ->> 'location');
    if a.location_id is null then raise exception 'Elige la isla' using errcode = '22023'; end if;
    if a.address is null then raise exception 'Falta la dirección' using errcode = '22023'; end if;
    if length(a.address) > 200 then raise exception 'La dirección es demasiado larga: como mucho, 200 letras' using errcode = '22023'; end if;
  end if;
  return public.activity_content(a);
end;
$$;

create or replace function public.my_activities()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('blocked', (
    select coalesce(jsonb_object_agg(i.id, public.activity_block(i)), '{}'::jsonb)
    from public.items i where lower(btrim(i.contributor_email)) = public.session_email()
  ), 'activities', coalesce(jsonb_agg(public.activity_content(a) || jsonb_build_object(
    'id', a.id, 'item_id', a.item_id, 'status', a.status, 'cancelled', a.cancelled,
    'review_note', a.review_note, 'updated_at', a.updated_at,
    'past', public.activity_end(a) < public.canary_today()
  ) order by a.starts_on, a.starts_at nulls first, a.id), '[]'::jsonb))
  from public.activities a
  join public.items i on i.id = a.item_id
  where lower(btrim(i.contributor_email)) = public.session_email();
$$;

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
    c := public.clean_activity(it.id, payload, a.starts_on, public.activity_end(a), false);
    perform public.write_activity(a.id, c);
  end if;
  select * into a from public.activities where id = a.id;
  return jsonb_build_object('id', a.id, 'status', a.status);
end;
$$;

create or replace function public.team_activity(
  p_id bigint, p_updated_at timestamptz, p_action text, payload jsonb default null, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  a public.activities%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Solo el equipo puede hacer esto' using errcode = '42501';
  end if;
  select * into a from public.activities where id = p_id for update;
  if not found then
    raise exception 'Esa actividad ya no está' using errcode = 'P0001';
  end if;
  if a.updated_at is distinct from p_updated_at then
    raise exception 'La actividad ha cambiado. Recarguen la lista para ver la última versión.' using errcode = 'P0001';
  end if;
  if p_action = 'delete' then
    delete from public.activities where id = a.id;
    return;
  elsif p_action = 'save' then
    perform public.write_activity(a.id, public.clean_activity(a.item_id, payload, a.starts_on, public.activity_end(a), true));
  elsif p_action is null or p_action not in ('hide', 'show', 'cancel', 'resume') then
    raise exception 'Acción desconocida' using errcode = '22023';
  end if;
  update public.activities set
    status = case p_action when 'hide' then 'hidden' when 'show' then 'published' else a.status end,
    cancelled = case p_action when 'cancel' then true when 'resume' then false else a.cancelled end,
    reviewed_by = auth.uid(), reviewed_at = now(),
    review_note = case when p_action = 'show' then null else coalesce(nullif(btrim(p_note), ''), review_note) end
  where id = a.id;
end;
$$;
