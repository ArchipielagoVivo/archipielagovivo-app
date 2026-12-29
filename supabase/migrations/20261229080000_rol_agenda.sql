-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Rol «Agenda» y eventos creados desde el panel
-- =====================================================================
-- Quien tiene el rol «agenda» crea, cambia, oculta y borra eventos, y nada más.
-- El organizador puede ser una entidad verificada o, solo desde el panel, un
-- nombre escrito a mano de quien no está en el mapa. is_staff() deja de valer para
-- cualquiera que esté en public.staff: solo para administración y
-- verificación. Así, todo lo que ya se apoya en ella (fichas, permisos,
-- suscriptores, blog, difusión…) queda cerrado a este rol. Lo de la agenda se
-- abre aparte, con can_manage_agenda().

alter table public.staff drop constraint staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('admin', 'verifier', 'agenda'));

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and role in ('admin', 'verifier'));
$$;

create function public.can_manage_agenda()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and role in ('admin', 'verifier', 'agenda'));
$$;
revoke all on function public.can_manage_agenda() from public, anon;
grant execute on function public.can_manage_agenda() to authenticated;

create or replace function public.add_staff_by_email(p_email text, p_role text default 'verifier')
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede añadir personas al equipo' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'verifier', 'agenda') then
    raise exception 'Rol no válido' using errcode = '22023';
  end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Esa persona aún no ha entrado nunca al panel. Pídele que entre una vez con su correo y vuelve a intentarlo.' using errcode = 'P0002';
  end if;
  insert into public.staff (user_id, role) values (uid, p_role)
  on conflict (user_id) do update set role = excluded.role;
  return uid;
end;
$$;


-- ---------------------------------------------------------------------
-- Eventos de quien no está en el mapa
-- ---------------------------------------------------------------------
-- Sin item_id, organizer es el nombre (o varios, separados por comas). Hace
-- falta el cartel o un enlace, para que se sepa de dónde sale. La web añade «Añadido por el equipo» para que no parezca que lo
-- publicó quien organiza. by_team: lo creó el equipo (created_by dice quién, y
-- solo se ve en el panel).

alter table public.activities alter column item_id drop not null;
alter table public.activities add column organizer text;
alter table public.activities add column by_team boolean not null default false;
alter table public.activities add constraint activities_organizer_check
  check ((item_id is null) <> (organizer is null) and (item_id is not null or url is not null or img is not null));

create or replace view public.public_activities
with (security_barrier = true)
as
select a.id, a.item_id, coalesce(p.name, a.organizer) as item_name, p.img as item_img,
       a.title, a.description, a.topic,
       a.starts_on, a.starts_at, public.activity_end(a) as ends_on, a.ends_at,
       a.mode, l.area, l.locality, l.layer, a.address, a.join_url,
       a.cost, a.price, a.url, a.contact, a.img, a.cancelled, a.updated_at,
       a.lat, a.lon, a.call_link, a.open_ended, a.kind, a.path,
       array(select o.path from public.activity_paths o where o.activity_id = a.id and o.path <> a.path order by o.path) as old_paths
from public.activities a
left join public.public_items p on p.id = a.item_id
cross join public.settings s
left join public.locations l on l.id = a.location_id
where a.status = 'published'
  and (a.item_id is null
    or (p.verification_status = 'verified' and p.type = any (s.activity_types)));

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
  -- La entidad, solo de su carpeta o la que ya lleva una suya: el equipo pudo
  -- subirla antes de asignársela.
  if a.img !~ '^actividades/[A-Z0-9-]{4,32}/[0-9a-f-]{36}\.(webp|jpg|png)$' or (a.img is not null and not p_team
     and split_part(a.img, '/', 2) is distinct from p_item
     and not exists (select 1 from public.activities x where x.item_id = p_item and x.img = a.img)) then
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
    raise exception 'Si el enlace de videoconferencia se da al apuntarse, pon un enlace de inscripción o un contacto' using errcode = '22023';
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
    -- El equipo copia carteles que a veces no la dicen.
    if a.address is null and not p_team then raise exception 'Falta la dirección' using errcode = '22023'; end if;
    if length(a.address) > 200 then raise exception 'La dirección es demasiado larga: como mucho, 200 letras' using errcode = '22023'; end if;
  end if;
  return public.activity_content(a);
end;
$$;

-- ---------------------------------------------------------------------
-- La agenda en el panel
-- ---------------------------------------------------------------------
-- Todas las actividades y las entidades que pueden organizar una. Es una
-- función, y no permiso sobre las tablas, para que el rol «agenda» no lea nada
-- de las fichas salvo el nombre público: de una que ya no se ve, ni eso.

create function public.team_agenda()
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
  return jsonb_build_object(
    'activities', (
      select coalesce(jsonb_agg(public.activity_content(a) || jsonb_build_object(
        'id', a.id, 'item_id', a.item_id, 'status', a.status, 'cancelled', a.cancelled,
        'review_note', a.review_note, 'updated_at', a.updated_at, 'created_at', a.created_at,
        'by_team', a.by_team, 'organizer', a.organizer,
        'item_name', coalesce(a.organizer, p.name, case when public.is_staff() then i.name end),
        'shown', exists (select 1 from public.public_activities v where v.id = a.id),
        'mine', a.created_by = auth.uid(),
        -- El correo de otra persona del equipo, no para el rol «agenda».
        'creator', case when a.by_team and public.is_staff() then (
          select coalesce(nullif(btrim(t.name), ''), u.email::text)
          from auth.users u left join public.staff t on t.user_id = u.id where u.id = a.created_by) end
      ) order by a.starts_on, a.id), '[]'::jsonb)
      from public.activities a
      left join public.items i on i.id = a.item_id
      left join public.public_items p on p.id = i.id),
    'organizers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name) order by lower(i.name), i.id), '[]'::jsonb)
      from public.items i where public.activity_block(i) is null));
end;
$$;

-- Quién organiza: item, el id de una entidad verificada, u organizer, un nombre.
create function public.clean_organizer(p jsonb, out item text, out name text)
language plpgsql
stable
set search_path = ''
as $$
begin
  item := nullif(btrim(p ->> 'item'), '');
  if item is not null then
    -- El mismo mensaje si no existe que si no está verificada.
    if not exists (select 1 from public.items i where i.id = item and public.activity_block(i) is null) then
      raise exception 'Elige una entidad verificada que se vea en el mapa' using errcode = '22023';
    end if;
    return;
  end if;
  name := nullif(btrim(regexp_replace(coalesce(p ->> 'organizer', ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '');
  if name is null then raise exception 'Escribe quién la organiza' using errcode = '22023'; end if;
  if length(name) > 200 then raise exception 'El nombre de quien organiza es demasiado largo: como mucho, 200 letras' using errcode = '22023'; end if;
  if coalesce(nullif(btrim(p ->> 'url'), ''), nullif(btrim(p ->> 'img'), '')) is null then
    raise exception 'Pon el cartel o un enlace público de la convocatoria' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.clean_organizer(jsonb) from public, anon, authenticated;

-- Evento nuevo desde el panel. Se publica al momento. Puede ser de un día que
-- ya pasó, para completar el histórico.   → { id }
create function public.team_add_activity(payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  o      record;
  c      jsonb;
  new_id bigint;
begin
  if not public.can_manage_agenda() then
    raise exception 'Solo el equipo puede hacer esto' using errcode = '42501';
  end if;
  c := public.clean_activity(null, payload, null, null, true);
  o := public.clean_organizer(payload);
  insert into public.activities (item_id, organizer, url, img, by_team, title, topic, starts_on, created_by)
  values (o.item, o.name, c ->> 'url', c ->> 'img', true, c ->> 'title', c ->> 'topic', (c ->> 'starts_on')::date, auth.uid())
  returning id into new_id;
  perform public.write_activity(new_id, c);
  return jsonb_build_object('id', new_id);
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
  c jsonb;
  o record;
begin
  if not public.can_manage_agenda() then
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
    c := public.clean_activity(a.item_id, payload, a.starts_on, public.activity_end(a), true);
    -- De las que creó el equipo se puede cambiar quién organiza: así se le
    -- asigna a una entidad que se inscribe después.
    if a.by_team and (a.item_id is null or payload ->> 'item' is distinct from a.item_id) then
      o := public.clean_organizer(payload);
      update public.activities set item_id = o.item, organizer = o.name, url = c ->> 'url', img = c ->> 'img' where id = a.id;
    end if;
    perform public.write_activity(a.id, c);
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

revoke all on function public.team_agenda(), public.team_add_activity(jsonb) from public, anon;
grant execute on function public.team_agenda(), public.team_add_activity(jsonb) to authenticated;

-- En item-images, solo la carpeta de las actividades.
create policy activity_images_agenda_all on storage.objects
  for all to authenticated
  using (bucket_id = 'item-images' and name ~ '^actividades/' and public.can_manage_agenda())
  with check (bucket_id = 'item-images' and name ~ '^actividades/[A-Z0-9-]{4,32}/[0-9a-f-]{36}\.(webp|jpg|png)$'
    and public.can_manage_agenda());


-- ---------------------------------------------------------------------
-- Avisos por correo
-- ---------------------------------------------------------------------
--   nueva, de la entidad                → al equipo
--   nueva o tocada por el equipo        → a quien lleva la ficha, si la hay

drop trigger activities_notify_new on public.activities;
drop trigger activities_notify_hidden on public.activities;
drop trigger activities_notify_visible on public.activities;
create trigger activities_notify_new
  after insert on public.activities
  for each row when (not new.by_team)
  execute function public.notify_activity('new', '');
create trigger activities_notify_added
  after insert on public.activities
  for each row when (new.by_team and new.item_id is not null)
  execute function public.notify_activity('team', 'added');
create trigger activities_notify_hidden
  after update on public.activities
  for each row when (new.item_id is not null and old.status = 'published' and new.status = 'hidden')
  execute function public.notify_activity('team', 'hidden');
create trigger activities_notify_visible
  after update on public.activities
  for each row when (new.item_id is not null and new.reviewed_at is distinct from old.reviewed_at and new.status = 'published')
  execute function public.notify_activity('team', 'changed');


-- ---------------------------------------------------------------------
-- Al fusionar dos fichas, sus actividades pasan a la que se queda
-- ---------------------------------------------------------------------
-- merge_items() apunta la fusión y luego borra la otra ficha, y con ella se
-- borraban sus actividades.

create function public.keep_merged_activities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.activities a set item_id = m.item_id
    from public.merged_items m
   where a.item_id = old.id and m.old_id = old.id and m.item_id <> old.id;
  return old;
end;
$$;
revoke all on function public.keep_merged_activities() from public, anon, authenticated;
create trigger items_keep_merged_activities
  before delete on public.items
  for each row execute function public.keep_merged_activities();
