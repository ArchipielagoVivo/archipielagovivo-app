-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA DE ACTIVIDADES
--
-- Quien lleva una ficha anuncia sus actividades desde mi-ficha/ y el
-- equipo las aprueba en el panel. La agenda solo anuncia y enlaza: aquí
-- no hay reservas ni pagos.
--
--   · Una actividad nueva no se ve hasta que se aprueba.
--   · Si se cambia una ya publicada, se sigue viendo la versión aprobada y
--     la nueva espera en `proposed`.
--   · Cancelarla o borrarla se aplica al momento.
--   · Solo las entidades verificadas anuncian actividades. Si una deja de
--     estarlo, o deja de verse en el mapa, sus actividades tampoco se ven.
--     Qué tipos de ficha pueden lo dice settings.activity_types: para
--     incluir a las personas, basta con '{entidad,persona}'.
--
-- Fechas y horas son las de Canarias, tal como se escriben.
-- Nadie fuera del equipo lee ni escribe la tabla: todo pasa por la vista
-- public_activities y las funciones de abajo.
-- =====================================================================

alter table public.settings add column activity_types text[] not null default '{entidad}';

create table public.activities (
  id          bigint generated always as identity primary key,
  item_id     text not null references public.items (id) on delete cascade on update cascade,
  status      text not null default 'pending' check (status in ('pending', 'published', 'rejected')),
  title       text not null,
  description text,
  topic       text not null,
  starts_on   date not null,
  starts_at   time,
  ends_on     date,          -- null: el mismo día
  ends_at     time,
  mode        text not null default 'in_person' check (mode in ('in_person', 'online', 'hybrid')),
  location_id bigint references public.locations (id) on delete set null,
  address     text,          -- pública
  join_url    text,          -- videoconferencia, pública; null si se da al apuntarse
  cost        text not null default 'free' check (cost in ('free', 'donation', 'paid')),
  price       text,          -- «5 €», «10 € · socias 8 €»
  url         text,          -- página web del evento
  contact     text,          -- público: correo, teléfono o red
  img         text,          -- ruta en item-images: actividades/<ficha>/<uuid>.webp
  cancelled   boolean not null default false,
  proposed    jsonb check (jsonb_typeof(proposed) = 'object'),
  created_by  uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (ends_on is null or ends_on > starts_on),
  check (proposed is null or status = 'published')
);

create index activities_item_idx on public.activities (item_id);
create index activities_date_idx on public.activities (status, starts_on);

create trigger activities_touch_updated_at
before update on public.activities
for each row execute function public.touch_updated_at();

alter table public.activities enable row level security;
create policy activities_staff_read on public.activities
  for select to authenticated using (public.is_staff());
revoke all on public.activities from anon, authenticated;
grant select on public.activities to authenticated;
grant all on public.activities to service_role;


-- ---------------------------------------------------------------------
-- Lo que ve todo el mundo
-- ---------------------------------------------------------------------

create view public.public_activities
with (security_barrier = true)
as
select a.id, a.item_id, p.name as item_name, p.img as item_img,
       a.title, a.description, a.topic,
       a.starts_on, a.starts_at, coalesce(a.ends_on, a.starts_on) as ends_on, a.ends_at,
       a.mode, l.area, l.locality, l.layer, a.address, a.join_url,
       a.cost, a.price, a.url, a.contact, a.img, a.cancelled, a.updated_at
from public.activities a
join public.public_items p on p.id = a.item_id
cross join public.settings s
left join public.locations l on l.id = a.location_id
where a.status = 'published'
  and p.verification_status = 'verified'
  and p.type = any (s.activity_types);

revoke all on public.public_activities from anon, authenticated;
grant select on public.public_activities to anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- Utilidades internas
-- ---------------------------------------------------------------------

create or replace function public.canary_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Atlantic/Canary')::date $$;

-- Por qué una ficha no puede anunciar actividades, o null si puede:
--   type      no es de un tipo que pueda (settings.activity_types)
--   pending   el equipo aún no la ha verificado
--   hidden    no se ve en el mapa
create or replace function public.activity_block(i public.items)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when not i.type = any (s.activity_types) then 'type'
    when i.status <> 'active' or i.verification_status = 'rejected' then 'hidden'
    when i.verification_status <> 'verified' or i.team_state is not distinct from 'unclaimed' then 'pending'
    when not exists (select 1 from public.public_items p where p.id = i.id) then 'hidden'
  end
  from public.settings s;
$$;

-- El contenido de una actividad, con la forma en que se guarda en `proposed`.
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
    'address', a.address, 'join_url', a.join_url, 'cost', a.cost, 'price', a.price,
    'url', a.url, 'contact', a.contact, 'img', a.img);
$$;

-- Revisa lo que llega del formulario y lo devuelve limpio.
create or replace function public.clean_activity(p_item text, p jsonb)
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
  foreach field in array array['title', 'topic', 'mode', 'address', 'join_url', 'cost', 'price', 'url', 'contact', 'img'] loop
    txt := nullif(btrim(regexp_replace(coalesce(p ->> field, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '');
    p := p || jsonb_build_object(field, txt);
  end loop;
  a.title := p ->> 'title';
  a.topic := p ->> 'topic';
  a.mode := coalesce(p ->> 'mode', 'in_person');
  a.address := p ->> 'address';
  a.join_url := p ->> 'join_url';
  a.cost := coalesce(p ->> 'cost', 'free');
  a.price := p ->> 'price';
  a.url := p ->> 'url';
  a.contact := p ->> 'contact';
  a.img := p ->> 'img';
  a.description := nullif(btrim(replace(coalesce(p ->> 'description', ''), E'\r\n', E'\n'), E' \t\n\r'), '');

  if a.title is null then raise exception 'Falta el nombre de la actividad' using errcode = '22023'; end if;
  if length(a.title) > 120 then raise exception 'El nombre es demasiado largo: como mucho, 120 letras' using errcode = '22023'; end if;
  if a.topic is null or length(a.topic) > 60 then raise exception 'Elige un tema' using errcode = '22023'; end if;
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
  if a.ends_on = a.starts_on then a.ends_on := null; end if;
  if a.ends_on < a.starts_on then raise exception 'El último día es anterior al primero' using errcode = '22023'; end if;
  if a.starts_at is null then a.ends_at := null; end if;
  if a.ends_on is null and a.ends_at <= a.starts_at then
    raise exception 'La hora de fin es anterior a la de inicio. Si acaba de madrugada, pon también el último día.' using errcode = '22023';
  end if;
  if coalesce(a.ends_on, a.starts_on) < public.canary_today() then
    raise exception 'Esa fecha ya ha pasado' using errcode = '22023';
  end if;
  if coalesce(a.ends_on, a.starts_on) > public.canary_today() + 730 then
    raise exception 'Esa fecha queda demasiado lejos: como mucho, dos años' using errcode = '22023';
  end if;

  if a.mode not in ('in_person', 'online', 'hybrid') then raise exception 'Elige si es presencial, en línea o híbrida' using errcode = '22023'; end if;
  if a.mode = 'in_person' then a.join_url := null;
  elsif coalesce(a.join_url, a.url, a.contact) is null then
    raise exception 'Si el enlace de videoconferencia se da al apuntarse, pon la página web del evento o un contacto' using errcode = '22023';
  end if;
  if a.mode = 'online' then
    a.address := null;
  else
    select l.id into a.location_id from public.locations l
    where l.label_key = public.normalize_key(p ->> 'location');
    if a.location_id is null then raise exception 'Elige la isla' using errcode = '22023'; end if;
    if a.address is null then raise exception 'Falta la dirección' using errcode = '22023'; end if;
    if length(a.address) > 200 then raise exception 'La dirección es demasiado larga: como mucho, 200 letras' using errcode = '22023'; end if;
  end if;
  return public.activity_content(a);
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
    cost = c ->> 'cost', price = c ->> 'price', url = c ->> 'url',
    contact = c ->> 'contact', img = c ->> 'img'
  where id = p_id;
$$;

revoke all on function public.canary_today(), public.activity_block(public.items), public.activity_content(public.activities),
  public.clean_activity(text, jsonb), public.write_activity(bigint, jsonb) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- Quien lleva la ficha
-- ---------------------------------------------------------------------

-- → { blocked: { ficha: motivo o null }, activities: [ … ] }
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
    'proposed', a.proposed, 'review_note', a.review_note, 'updated_at', a.updated_at,
    'past', coalesce(a.ends_on, a.starts_on) < public.canary_today()
  ) order by a.starts_on, a.starts_at nulls first, a.id), '[]'::jsonb))
  from public.activities a
  join public.items i on i.id = a.item_id
  where lower(btrim(i.contributor_email)) = public.session_email();
$$;

-- Actividad nueva (p_id null) o cambios en una que ya está.
--   → { id, status, proposed: si los cambios esperan revisión }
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
  c := public.clean_activity(it.id, payload);

  if p_id is null then
    if (select count(*) from public.activities where item_id = it.id and created_at > now() - interval '1 day') >= 30 then
      raise exception 'Has añadido muchas actividades hoy. Sigue mañana o escríbenos.' using errcode = 'P0001';
    end if;
    insert into public.activities (item_id, title, topic, starts_on, created_by)
    values (it.id, c ->> 'title', c ->> 'topic', (c ->> 'starts_on')::date, auth.uid())
    returning * into a;
    perform public.write_activity(a.id, c);
  else
    select * into a from public.activities where id = p_id and item_id = it.id for update;
    if not found then
      raise exception 'Esa actividad ya no está' using errcode = 'P0001';
    end if;
    if a.status = 'published' then
      update public.activities
         set proposed = case when c = public.activity_content(a) then null else c end, review_note = null
       where id = a.id;
    else
      perform public.write_activity(a.id, c);
      update public.activities set status = 'pending', review_note = null where id = a.id;
    end if;
  end if;
  select * into a from public.activities where id = a.id;
  return jsonb_build_object('id', a.id, 'status', a.status, 'proposed', a.proposed is not null);
end;
$$;

-- Cancelada: se sigue viendo, tachada, para avisar a quien pensaba ir.
create or replace function public.cancel_activity(p_id bigint, p_cancelled boolean)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.activities a set cancelled = p_cancelled
    from public.items i
   where a.id = p_id and i.id = a.item_id
     and lower(btrim(i.contributor_email)) = public.session_email();
  return found;
end;
$$;

create or replace function public.delete_activity(p_id bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from public.activities a
   where a.id = p_id and (public.is_staff() or exists (
     select 1 from public.items i
     where i.id = a.item_id and lower(btrim(i.contributor_email)) = public.session_email()));
  return found;
end;
$$;


-- ---------------------------------------------------------------------
-- Revisión del equipo
-- ---------------------------------------------------------------------
-- p_updated_at es el de la versión que se está viendo: si ha cambiado
-- entretanto, no se aprueba algo que nadie ha leído.
-- Sin aprobar: una nueva queda como no publicada; de una ya publicada se
-- descartan los cambios y sigue la versión anterior. Sobre una publicada
-- sin cambios pendientes, la retira de la agenda.

create or replace function public.review_activity(
  p_id bigint, p_approve boolean, p_updated_at timestamptz, p_note text default null)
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
    raise exception 'Solo el equipo puede revisar actividades' using errcode = '42501';
  end if;
  select * into a from public.activities where id = p_id for update;
  if not found then
    raise exception 'Esa actividad ya no está' using errcode = 'P0001';
  end if;
  if a.updated_at is distinct from p_updated_at then
    raise exception 'La actividad ha cambiado. Recarguen la lista para ver la última versión.' using errcode = 'P0001';
  end if;
  if p_approve and a.proposed is not null then
    perform public.write_activity(a.id, a.proposed);
  end if;
  update public.activities set
    status = case when p_approve or a.proposed is not null then 'published' else 'rejected' end,
    proposed = null, reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '')
  where id = a.id;
end;
$$;

revoke all on function public.my_activities(), public.save_activity(text, bigint, jsonb),
  public.cancel_activity(bigint, boolean), public.delete_activity(bigint),
  public.review_activity(bigint, boolean, timestamptz, text) from public, anon;
grant execute on function public.my_activities(), public.save_activity(text, bigint, jsonb),
  public.cancel_activity(bigint, boolean), public.delete_activity(bigint),
  public.review_activity(bigint, boolean, timestamptz, text) to authenticated;


-- ---------------------------------------------------------------------
-- Imágenes
-- ---------------------------------------------------------------------
-- En item-images, actividades/<ficha>/<uuid>.webp. Quien lleva la ficha sube
-- y borra las suyas; el equipo, todas (política item_images_staff_all).

create or replace function public.owns_activity_image(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_name ~ '^actividades/[A-Z0-9-]{4,32}/[0-9a-f-]{36}\.(webp|jpg|png)$' and exists (
    select 1 from public.items i
    where i.id = split_part(p_name, '/', 2)
      and lower(btrim(i.contributor_email)) = public.session_email());
$$;
revoke all on function public.owns_activity_image(text) from public, anon;
grant execute on function public.owns_activity_image(text) to authenticated;

create policy activity_images_owner_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'item-images' and public.owns_activity_image(name));
-- Para borrar, Storage también necesita poder leer la fila.
create policy activity_images_owner_read on storage.objects
  for select to authenticated
  using (bucket_id = 'item-images' and public.owns_activity_image(name));
create policy activity_images_owner_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'item-images' and public.owns_activity_image(name));


-- ---------------------------------------------------------------------
-- Avisos por correo (misma función y secretos que las altas)
-- ---------------------------------------------------------------------
--   nueva o con cambios por revisar → al equipo
--   revisada                        → a quien lleva la ficha

create or replace function public.notify_activity()
returns trigger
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
  if fn_url is null or fn_secret is null then return null; end if;

  perform net.http_post(
    url     := fn_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := (
      select jsonb_build_object('type', tg_op, 'table', 'activities', 'record', jsonb_build_object(
        'id', i.id,
        'activity_id', new.id,
        'name', i.name,
        'contributor_email', i.contributor_email,
        'contributor_name', i.contributor_name,
        'title', new.title,
        'starts_on', new.starts_on,
        'event', tg_argv[0],
        'status', new.status,
        -- Cambios sobre una ya publicada, y si se han aprobado.
        'was_change', tg_op = 'UPDATE' and old.status = 'published',
        'approved', new.status = 'published' and (tg_op = 'INSERT' or old.proposed is null
                    or public.activity_content(new) = old.proposed),
        'review_note', new.review_note))
      from public.items i where i.id = new.item_id));
  return null;
exception when others then
  -- Un fallo del aviso nunca debe impedir guardar.
  raise warning 'notify_activity: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.notify_activity() from public, anon, authenticated;

create trigger activities_notify_new
  after insert on public.activities
  for each row execute function public.notify_activity('new');
create trigger activities_notify_proposal
  after update on public.activities
  for each row when (
    (new.proposed is not null and old.proposed is null)
    or (new.status = 'pending' and old.status = 'rejected'))
  execute function public.notify_activity('changed');
create trigger activities_notify_review
  after update on public.activities
  for each row when (new.reviewed_at is distinct from old.reviewed_at)
  execute function public.notify_activity('reviewed');


-- ---------------------------------------------------------------------
-- Boletín
-- ---------------------------------------------------------------------
-- La última campaña de Brevo, también cuando solo llevaba actividades.
alter table public.settings add column newsletter_last_campaign_id bigint;
