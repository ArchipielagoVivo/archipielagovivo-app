-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Publicación directa
-- Lo que anuncia una entidad verificada se ve al momento, sin aprobación
-- previa. El equipo puede cambiarlo, ocultarlo o borrarlo después, y recibe
-- un aviso de cada actividad nueva. Las pasadas se quedan como histórico.
-- =====================================================================

drop trigger activities_notify_new on public.activities;
drop trigger activities_notify_proposal on public.activities;
drop trigger activities_notify_review on public.activities;

-- Lo que esperaba aprobación pasa a verse.
select public.write_activity(id, proposed) from public.activities where proposed is not null;
alter table public.activities drop constraint activities_status_check;
update public.activities set status = case status when 'rejected' then 'hidden' else 'published' end;
alter table public.activities
  alter column status set default 'published',
  add constraint activities_status_check check (status in ('published', 'hidden')),
  drop column proposed;

drop function public.review_activity(bigint, boolean, timestamptz, text);
drop function public.clean_activity(text, jsonb);
drop function public.clean_activity_fields(text, jsonb);

-- Revisa lo que llega del formulario y lo devuelve limpio. p_first y p_last
-- son los días que ya tenía (null si es nueva): quien lleva la ficha no puede
-- poner una fecha pasada ni cambiar la de una que ya pasó; el equipo, sí.
create function public.clean_activity(p_item text, p jsonb, p_first date, p_last date, p_team boolean)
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
  if not p_team and (a.starts_on, coalesce(a.ends_on, a.starts_on)) is distinct from (p_first, p_last) then
    if p_last < public.canary_today() then
      raise exception 'Esta actividad ya pasó y su fecha no se cambia. Para repetirla, cópiala en otra fecha.' using errcode = '22023';
    elsif coalesce(a.ends_on, a.starts_on) < public.canary_today() then
      raise exception 'Esa fecha ya ha pasado' using errcode = '22023';
    end if;
  end if;
  if coalesce(a.ends_on, a.starts_on) > public.canary_today() + 730 then
    raise exception 'Esa fecha queda demasiado lejos: como mucho, dos años' using errcode = '22023';
  end if;

  if a.mode not in ('in_person', 'online', 'hybrid') then raise exception 'Elige si es presencial, online o híbrida' using errcode = '22023'; end if;
  if a.mode = 'in_person' then a.join_url := null;
  elsif coalesce(a.join_url, a.url, a.contact) is null then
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

revoke all on function public.clean_activity(text, jsonb, date, date, boolean) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- Quien lleva la ficha
-- ---------------------------------------------------------------------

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
    'past', coalesce(a.ends_on, a.starts_on) < public.canary_today()
  ) order by a.starts_on, a.starts_at nulls first, a.id), '[]'::jsonb))
  from public.activities a
  join public.items i on i.id = a.item_id
  where lower(btrim(i.contributor_email)) = public.session_email();
$$;

-- Actividad nueva (p_id null) o cambios en una que ya está. Se ven al momento,
-- salvo que el equipo la haya ocultado: entonces sigue oculta.
--   → { id, status }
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
    c := public.clean_activity(it.id, payload, a.starts_on, coalesce(a.ends_on, a.starts_on), false);
    perform public.write_activity(a.id, c);
  end if;
  select * into a from public.activities where id = a.id;
  return jsonb_build_object('id', a.id, 'status', a.status);
end;
$$;


-- ---------------------------------------------------------------------
-- Equipo
-- ---------------------------------------------------------------------
-- p_action: save (con payload), hide, show, cancel, resume o delete.
-- p_updated_at es el de la versión que se está viendo: si ha cambiado
-- entretanto, no se pisa algo que nadie ha leído.

create function public.team_activity(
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
    perform public.write_activity(a.id, public.clean_activity(a.item_id, payload, a.starts_on, coalesce(a.ends_on, a.starts_on), true));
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

revoke all on function public.team_activity(bigint, timestamptz, text, jsonb, text) from public, anon;
grant execute on function public.team_activity(bigint, timestamptz, text, jsonb, text) to authenticated;


-- ---------------------------------------------------------------------
-- Avisos por correo
-- ---------------------------------------------------------------------
--   nueva                  → al equipo
--   tocada por el equipo   → a quien lleva la ficha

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
        'action', tg_argv[1],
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
  for each row execute function public.notify_activity('new', '');
create trigger activities_notify_hidden
  after update on public.activities
  for each row when (old.status = 'published' and new.status = 'hidden')
  execute function public.notify_activity('team', 'hidden');
create trigger activities_notify_visible
  after update on public.activities
  for each row when (new.reviewed_at is distinct from old.reviewed_at and new.status = 'published')
  execute function public.notify_activity('team', 'changed');
