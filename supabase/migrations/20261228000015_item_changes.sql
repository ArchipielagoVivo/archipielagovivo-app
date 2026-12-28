-- =====================================================================
-- ARCHIPIÉLAGO VIVO · CADA QUIEN EDITA SU FICHA
--
-- Quien inscribió una ficha entra en mi-ficha/ con un enlace a su correo
-- (el de contacto privado, items.contributor_email) y propone cambios.
--
--   · Ficha ya verificada (o rechazada): los cambios quedan en
--     public.item_changes hasta que el equipo los aprueba en el panel.
--     Mientras tanto se sigue viendo la versión anterior.
--   · Ficha aún sin verificar: se aplican al momento; ya está pendiente
--     de que el equipo la revise.
--   · Lo que retira información del público (borrar un dato, marcarlo como
--     privado, retirar el permiso) se aplica siempre al momento.
--
-- Nadie fuera del equipo lee ni escribe directamente items ni
-- item_changes: todo pasa por las funciones de abajo, que comprueban que
-- el correo confirmado de la sesión es el de la ficha.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Cambios propuestos e historial
-- ---------------------------------------------------------------------
-- changes: { clave: { "from": antes, "to": después } }. Claves:
--   name · location (etiqueta) · img · data.<campo>
--   public.<campo>      se publica o deja de publicarse un dato
--   consent.<permiso>   se da o se retira un permiso
-- Si se borra un dato, no se guarda su valor: { "removed": true }.

create table public.item_changes (
  id          bigint generated always as identity primary key,
  item_id     text not null references public.items (id) on delete cascade on update cascade,
  status      text not null default 'pending'
              check (status in ('pending', 'approved', 'rejected', 'applied', 'cancelled')),
  changes     jsonb not null check (jsonb_typeof(changes) = 'object'),
  created_by  uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Como mucho una propuesta pendiente por ficha.
create unique index item_changes_one_pending on public.item_changes (item_id) where status = 'pending';
create index item_changes_item_idx on public.item_changes (item_id, created_at desc);
create index items_contributor_email_idx on public.items (lower(btrim(contributor_email)));

create trigger item_changes_touch_updated_at
before update on public.item_changes
for each row execute function public.touch_updated_at();

alter table public.item_changes enable row level security;

-- El equipo lee; nadie escribe si no es a través de las funciones.
create policy item_changes_staff_read on public.item_changes
  for select to authenticated using (public.is_staff());

revoke all on public.item_changes from anon, authenticated;
grant select on public.item_changes to authenticated;
grant all on public.item_changes to service_role;


-- Ahora puede iniciar sesión cualquiera, no solo el equipo: los ajustes
-- internos (listas de correo, enlace de WhatsApp…) quedan para el equipo.
drop policy settings_public_read on public.settings;
create policy settings_public_read on public.settings
  for select to anon using (true);
create policy settings_staff_read on public.settings
  for select to authenticated using (public.is_staff());


-- ---------------------------------------------------------------------
-- Utilidades internas
-- ---------------------------------------------------------------------

-- Correo confirmado de la sesión, o null.
create or replace function public.session_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(lower(btrim(u.email)), '')
  from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;

-- Valor comparable: sin espacios sobrantes, saltos de línea iguales y
-- listas sin importar el orden. Vacío = null.
create or replace function public.comparable_value(v jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when v is null or jsonb_typeof(v) = 'null' then null
    when jsonb_typeof(v) = 'string' then
      to_jsonb(nullif(btrim(replace(v #>> '{}', E'\r\n', E'\n'), E' \t\n\r'), ''))
    when jsonb_typeof(v) = 'array' then
      (select jsonb_agg(e order by e) from jsonb_array_elements(v) e)
    else v
  end;
$$;

-- Campos que ve y edita quien lleva la ficha: los del formulario público.
create or replace function public.owner_fields(p_type text)
returns setof jsonb
language sql
stable
set search_path = ''
as $$
  select f
  from public.item_types t
  cross join lateral jsonb_array_elements(t.fields) f
  where t.slug = p_type
    and coalesce((f ->> 'submit')::boolean, true)
    and not coalesce((f ->> 'staff_only')::boolean, false);
$$;

-- Escribe en la ficha los cambios de contenido de un conjunto.
create or replace function public.apply_item_changes(p_item text, p_changes jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it  public.items%rowtype;
  loc public.locations%rowtype;
  k   text;
  c   jsonb;
  key text;
begin
  select * into strict it from public.items where id = p_item for update;

  for k, c in select * from jsonb_each(p_changes) loop
    if k = 'name' then
      it.name := c ->> 'to';
    elsif k = 'img' then
      it.img := c ->> 'to';
    elsif k = 'location' then
      select * into loc from public.locations where label = c ->> 'to';
      if not found then
        raise exception 'La ubicación «%» ya no existe', c ->> 'to' using errcode = '22023';
      end if;
      it.location_id := loc.id;
      it.location_text := loc.label;
      it.area := loc.area;
      it.locality := loc.locality;
      -- El punto exacto era el de la ubicación anterior.
      it.lat := null;
      it.lon := null;
    elsif k like 'data.%' then
      key := substr(k, 6);
      if c ? 'to' and jsonb_typeof(c -> 'to') <> 'null' then
        it.data := it.data || jsonb_build_object(key, c -> 'to');
      else
        it.data := it.data - key;
      end if;
    elsif k like 'public.%' then
      key := substr(k, 8);
      it.private_fields := array_remove(it.private_fields, key);
      if not (c ->> 'to')::boolean then
        it.private_fields := it.private_fields || key;
      end if;
    end if;
  end loop;

  update public.items set
    name = it.name, img = it.img, data = it.data, private_fields = it.private_fields,
    location_id = it.location_id, location_text = it.location_text,
    area = it.area, locality = it.locality, lat = it.lat, lon = it.lon
  where id = p_item;
end;
$$;

revoke all on function public.session_email() from public, anon, authenticated;
revoke all on function public.comparable_value(jsonb) from public, anon, authenticated;
revoke all on function public.owner_fields(text) from public, anon, authenticated;
revoke all on function public.apply_item_changes(text, jsonb) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- Mis fichas
-- ---------------------------------------------------------------------
-- Solo las que tienen como contacto privado el correo de la sesión, y sin
-- lo que es interno del equipo (notas, campos que no se preguntan).

create or replace function public.my_items()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'type', i.type,
    'name', i.name,
    'status', i.status,
    'verification_status', i.verification_status,
    'location', l.label,
    'img', i.img,
    'data', (
      select coalesce(jsonb_object_agg(f ->> 'key', i.data -> (f ->> 'key')), '{}'::jsonb)
      from public.owner_fields(i.type) f
      where i.data ? (f ->> 'key')
    ),
    'private_fields', to_jsonb(i.private_fields),
    'contributor_name', i.contributor_name,
    'contributor_email', i.contributor_email,
    'consents', (
      select coalesce(jsonb_object_agg(c.purpose, true), '{}'::jsonb)
      from public.consents c
      where c.item_id = i.id and c.status = 'granted' and c.withdrawn_at is null
    ),
    'created_at', i.created_at,
    'updated_at', i.updated_at,
    'pending', (
      select jsonb_build_object('changes', p.changes, 'updated_at', p.updated_at)
      from public.item_changes p
      where p.item_id = i.id and p.status = 'pending'
    ),
    'last_review', (
      select jsonb_build_object('status', r.status, 'note', r.review_note, 'at', r.reviewed_at)
      from public.item_changes r
      where r.item_id = i.id and r.status in ('approved', 'rejected')
      order by r.reviewed_at desc limit 1
    )
  ) order by i.name), '[]'::jsonb)
  from public.items i
  left join public.locations l on l.id = i.location_id
  where lower(btrim(i.contributor_email)) = public.session_email();
$$;


-- ---------------------------------------------------------------------
-- Guardar cambios
-- ---------------------------------------------------------------------
--   select public.submit_item_change('ABCDEFGH', '{
--     "updated_at": "…",                    (el de my_items: evita pisar cambios del equipo)
--     "name": "…", "location": "…",
--     "img": "https://… | pending/…" | null (null = quitarla; sin la clave = no cambia)
--     "data": { … }, "private_fields": [ … ],  (completos: lo que falta se borra)
--     "contributor_name": "…",
--     "consents": { "publication": true }, "consent_texts": { "publication": "…" }
--   }')
--   → { "applied": n, "pending": n }

create or replace function public.submit_item_change(p_item text, payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it         public.items%rowtype;
  mail       text := public.session_email();
  now_set    jsonb := '{}'::jsonb;   -- se aplica ya
  later_set  jsonb := '{}'::jsonb;   -- espera al equipo
  removed    text[] := '{}';
  hides      boolean := false;       -- algo ha dejado de ser público
  f          jsonb;
  k          text;
  v          jsonb;
  old_v      jsonb;
  allowed    text[];
  wanted     text[];
  old_label  text;
  loc_label  text;
  img_value  text;
  c          record;
  active     public.consents%rowtype;
  txt        text;
  version    text;
begin
  if mail is null then
    raise exception 'Entra con tu correo para editar tu ficha' using errcode = '42501';
  end if;

  select * into it from public.items
  where id = p_item and lower(btrim(contributor_email)) = mail
  for update;
  -- El mismo mensaje si no existe que si es de otra persona.
  if not found then
    raise exception 'No encontramos esa ficha entre las tuyas' using errcode = '42501';
  end if;

  if jsonb_typeof(payload) is distinct from 'object'
     or jsonb_typeof(payload -> 'data') is distinct from 'object'
     or jsonb_typeof(payload -> 'private_fields') is distinct from 'array' then
    raise exception 'Faltan datos de la ficha' using errcode = '22023';
  end if;
  if length(payload::text) > 100000 then
    raise exception 'La ficha es demasiado larga' using errcode = '22023';
  end if;
  if (payload ->> 'updated_at')::timestamptz is distinct from it.updated_at then
    raise exception 'La ficha ha cambiado mientras la editabas. Vuelve a abrirla para no perder nada.'
      using errcode = 'P0001';
  end if;
  if (select count(*) from public.item_changes
      where item_id = it.id and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Demasiados cambios seguidos, prueba más tarde' using errcode = 'P0001';
  end if;

  -- Nombre
  v := public.comparable_value(payload -> 'name');
  if v is null or jsonb_typeof(v) <> 'string' then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;
  if length(v #>> '{}') > 160 then
    raise exception 'El nombre es demasiado largo' using errcode = '22023';
  end if;
  if v is distinct from public.comparable_value(to_jsonb(it.name)) then
    later_set := later_set || jsonb_build_object('name', jsonb_build_object('from', it.name, 'to', v));
  end if;

  -- Ubicación
  select label into old_label from public.locations where id = it.location_id;
  if payload ->> 'location' is not null then
    select label into loc_label from public.locations
    where label_key = public.normalize_key(payload ->> 'location');
    if not found then
      raise exception 'Elige una ubicación de la lista' using errcode = '22023';
    end if;
    if loc_label is distinct from old_label then
      later_set := later_set || jsonb_build_object('location',
        jsonb_build_object('from', old_label, 'to', loc_label));
    end if;
  end if;

  -- Imagen
  if payload ? 'img' then
    img_value := nullif(btrim(payload ->> 'img'), '');
    if img_value is null then
      if it.img is not null then
        now_set := now_set || '{"img": {"removed": true}}'::jsonb;
        removed := removed || 'img'::text;
      end if;
    elsif img_value is distinct from it.img then
      if img_value !~ '^(https?://|pending/)' or length(img_value) > 2000 then
        raise exception 'La imagen no es válida' using errcode = '22023';
      end if;
      later_set := later_set || jsonb_build_object('img', jsonb_build_object('from', it.img, 'to', img_value));
    end if;
  end if;

  -- Campos del tipo
  for f in select * from public.owner_fields(it.type) loop
    k := f ->> 'key';
    v := public.comparable_value(payload -> 'data' -> k);
    old_v := it.data -> k;
    if f ->> 'type' = 'multiselect' and jsonb_typeof(old_v) = 'string' then
      old_v := jsonb_build_array(old_v);
    end if;

    if v is null then
      if coalesce((f ->> 'required')::boolean, false) then
        raise exception 'Falta el campo obligatorio: %', f ->> 'label' using errcode = '22023';
      end if;
      if it.data ? k then
        now_set := now_set || jsonb_build_object('data.' || k, '{"removed": true}'::jsonb);
        removed := removed || ('data.' || k);
      end if;
      continue;
    end if;

    if jsonb_typeof(v) is distinct from (case f ->> 'type'
         when 'multiselect' then 'array'
         when 'boolean' then 'boolean'
         when 'number' then 'number'
         else 'string' end) then
      raise exception 'El campo «%» no es válido', f ->> 'label' using errcode = '22023';
    end if;
    if jsonb_typeof(v) = 'array' and exists (
      select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'string') then
      raise exception 'El campo «%» no es válido', f ->> 'label' using errcode = '22023';
    end if;
    if v is distinct from public.comparable_value(old_v) then
      later_set := later_set || jsonb_build_object('data.' || k,
        jsonb_build_object('from', old_v, 'to', v));
    end if;
  end loop;

  -- Qué no se publica: ocultar es inmediato; volver a mostrar se revisa.
  -- Lo que el equipo ocultó y no se puede elegir aquí se queda como está.
  select array['location', 'img'] || coalesce(array_agg(x ->> 'key'), '{}') into allowed
  from public.owner_fields(it.type) x
  where coalesce((x ->> 'public')::boolean, true)
    and coalesce((x ->> 'can_be_private')::boolean, false);
  select coalesce(array_agg(distinct value), '{}') into wanted
  from jsonb_array_elements_text(payload -> 'private_fields')
  where value = any (allowed);

  foreach k in array allowed loop
    if k = any (wanted) and not (k = any (it.private_fields)) then
      now_set := now_set || jsonb_build_object('public.' || k, '{"from": true, "to": false}'::jsonb);
      hides := true;
    elsif k = any (it.private_fields) and not (k = any (wanted)) then
      if ('data.' || k) = any (removed) or (k = 'img' and 'img' = any (removed))
         or not (k = 'location' or (k = 'img' and (it.img is not null or later_set ? 'img'))
                 or it.data ? k or later_set ? ('data.' || k)) then
        null; -- sin dato no hay nada que volver a publicar; sigue protegido
      else
        later_set := later_set || jsonb_build_object('public.' || k, '{"from": false, "to": true}'::jsonb);
      end if;
    end if;
  end loop;
  hides := hides or cardinality(removed) > 0;

  -- Permisos: se dan y se retiran al momento, con el texto aceptado.
  select consent_version into version from public.settings;
  if jsonb_typeof(payload -> 'consents') = 'object' then
    for c in select key, value from jsonb_each(payload -> 'consents') limit 20 loop
      continue when c.key !~ '^[a-z0-9_]{1,40}$' or jsonb_typeof(c.value) <> 'boolean';
      -- El permiso para la TV que anota el equipo no se toca desde aquí.
      continue when c.key = 'tv';

      txt := null;
      if jsonb_typeof(payload #> array['consent_texts', c.key]) = 'string' then
        txt := nullif(btrim(left(regexp_replace(
          payload #>> array['consent_texts', c.key], '[[:cntrl:]]+', ' ', 'g'), 2000)), '');
      end if;

      select * into active from public.consents
      where item_id = it.id and purpose = c.key and status = 'granted' and withdrawn_at is null
      order by granted_at desc, consent_id desc limit 1;

      if c.value = 'true'::jsonb then
        if active.consent_id is null or active.consent_text is distinct from txt then
          update public.consents
             set status = 'withdrawn', withdrawn_at = now(),
                 notes = concat_ws(' · ', notes, 'Sustituido al editar la ficha')
           where item_id = it.id and purpose = c.key and status = 'granted' and withdrawn_at is null;
          insert into public.consents (item_id, purpose, status, consent_version, consent_text, source, recorded_by)
          values (it.id, c.key, 'granted', version, txt, 'owner_edit', mail);
          if active.consent_id is null and c.key <> 'accuracy' then
            now_set := now_set || jsonb_build_object('consent.' || c.key, '{"from": false, "to": true}'::jsonb);
          end if;
        end if;
      elsif active.consent_id is not null then
        update public.consents
           set status = 'withdrawn', withdrawn_at = now(),
               notes = concat_ws(' · ', notes, 'Retirado por la persona al editar su ficha')
         where item_id = it.id and purpose = c.key and status = 'granted' and withdrawn_at is null;
        now_set := now_set || jsonb_build_object('consent.' || c.key, '{"from": true, "to": false}'::jsonb);
        if c.key = 'publication' then
          update public.announcements
             set status = 'skipped', error = 'La persona ha retirado el permiso de publicación'
           where item_id = it.id and status in ('draft', 'approved');
        end if;
      end if;
    end loop;
  end if;

  -- Nombre de contacto: privado, no necesita revisión.
  if payload ? 'contributor_name' then
    txt := nullif(btrim(left(payload ->> 'contributor_name', 200)), '');
    if txt is distinct from it.contributor_name then
      update public.items set contributor_name = txt where id = it.id;
    end if;
  end if;

  -- Una ficha sin verificar ya está pendiente de revisión: todo va directo.
  if it.verification_status = 'pending' then
    now_set := now_set || later_set;
    later_set := '{}'::jsonb;
  end if;

  if now_set <> '{}'::jsonb then
    perform public.apply_item_changes(it.id, now_set);
    insert into public.item_changes (item_id, status, changes, created_by)
    values (it.id, 'applied', now_set, auth.uid());
  end if;

  -- Un dato borrado tampoco se conserva en el historial.
  if cardinality(removed) > 0 then
    update public.item_changes h
       set changes = (
         select jsonb_object_agg(e.key,
           case when e.key = any (removed) then '{"removed": true}'::jsonb else e.value end)
         from jsonb_each(h.changes) e)
     where h.item_id = it.id and h.changes ?| removed;
  end if;

  -- Los textos de difusión sin publicar se rehacen sin lo que se retiró.
  if hides then
    update public.announcements a
       set body = public.build_welcome_text(i), status = 'draft'
      from public.items i
     where i.id = it.id and a.item_id = i.id
       and a.channel in ('social', 'whatsapp') and a.status in ('draft', 'approved');
  end if;

  if later_set = '{}'::jsonb then
    update public.item_changes set status = 'cancelled'
     where item_id = it.id and status = 'pending';
  else
    insert into public.item_changes (item_id, status, changes, created_by)
    values (it.id, 'pending', later_set, auth.uid())
    on conflict (item_id) where status = 'pending'
    do update set changes = excluded.changes, created_by = excluded.created_by;
  end if;

  return jsonb_build_object(
    'applied', (select count(*) from jsonb_object_keys(now_set)),
    'pending', (select count(*) from jsonb_object_keys(later_set)));
end;
$$;


-- Descartar la propuesta pendiente.
create or replace function public.cancel_item_change(p_item text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.item_changes h set status = 'cancelled'
    from public.items i
   where h.item_id = p_item and h.status = 'pending' and i.id = h.item_id
     and lower(btrim(i.contributor_email)) = public.session_email();
  return found;
end;
$$;


-- ---------------------------------------------------------------------
-- Revisión del equipo
-- ---------------------------------------------------------------------
-- p_updated_at es el de la propuesta que se está viendo: si la persona la
-- ha cambiado entretanto, no se aprueba algo que nadie ha leído.
-- No toca la fecha de verificación de una ficha ya verificada.

create or replace function public.review_item_change(
  p_change bigint, p_approve boolean, p_updated_at timestamptz, p_note text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ch public.item_changes%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Solo el equipo puede revisar cambios' using errcode = '42501';
  end if;

  -- Primero la ficha y luego la propuesta, en el mismo orden que al guardar.
  perform 1 from public.items
  where id = (select item_id from public.item_changes where id = p_change) for update;
  select * into ch from public.item_changes where id = p_change for update;
  if not found or ch.status <> 'pending' then
    raise exception 'Estos cambios ya no están pendientes' using errcode = 'P0001';
  end if;
  if ch.updated_at is distinct from p_updated_at then
    raise exception 'La persona ha vuelto a cambiar su propuesta. Cierra y abre la ficha para ver la última.'
      using errcode = 'P0001';
  end if;

  if p_approve then
    perform public.apply_item_changes(ch.item_id, ch.changes);
    update public.items set verification_status = 'verified'
     where id = ch.item_id and verification_status <> 'verified';
  end if;

  update public.item_changes
     set status = case when p_approve then 'approved' else 'rejected' end,
         reviewed_by = auth.uid(), reviewed_at = now(),
         review_note = nullif(btrim(p_note), '')
   where id = ch.id;
end;
$$;


revoke all on function public.my_items() from public, anon;
revoke all on function public.submit_item_change(text, jsonb) from public, anon;
revoke all on function public.cancel_item_change(text) from public, anon;
revoke all on function public.review_item_change(bigint, boolean, timestamptz, text) from public, anon;
grant execute on function public.my_items() to authenticated;
grant execute on function public.submit_item_change(text, jsonb) to authenticated;
grant execute on function public.cancel_item_change(text) to authenticated;
grant execute on function public.review_item_change(bigint, boolean, timestamptz, text) to authenticated;


-- ---------------------------------------------------------------------
-- Avisos por correo (misma función y secretos que las altas)
-- ---------------------------------------------------------------------
--   propuesta nueva        → al equipo
--   aprobada o no aprobada → a quien lleva la ficha

create or replace function public.notify_item_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  fn_url    text;
  fn_secret text;
begin
  select decrypted_secret into fn_url
  from vault.decrypted_secrets where name = 'notify_verifiers_url';
  select decrypted_secret into fn_secret
  from vault.decrypted_secrets where name = 'notify_verifiers_secret';
  if fn_url is null or fn_secret is null then
    return new;
  end if;

  perform net.http_post(
    url     := fn_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := (
      select jsonb_build_object(
        'type', tg_op,
        'table', 'item_changes',
        'record', jsonb_build_object(
          'id', i.id,
          'name', i.name,
          'contributor_email', i.contributor_email,
          'contributor_name', i.contributor_name,
          'change_status', new.status,
          'review_note', new.review_note,
          -- Solo qué campos cambian, no su contenido.
          'fields', (
            select jsonb_agg(distinct case
              when k = 'name' then 'Nombre'
              when k in ('location', 'public.location') then 'Ubicación'
              when k in ('img', 'public.img') then 'Imagen'
              else coalesce((
                select f ->> 'label' from public.item_types t
                cross join lateral jsonb_array_elements(t.fields) f
                where t.slug = i.type and f ->> 'key' = split_part(k, '.', 2) limit 1), k)
            end)
            from jsonb_object_keys(new.changes) k)
        )
      )
      from public.items i where i.id = new.item_id
    )
  );
  return new;
exception when others then
  -- Un fallo del aviso nunca debe impedir guardar.
  raise warning 'notify_item_change: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.notify_item_change() from public, anon, authenticated;

create trigger item_changes_notify_new
  after insert on public.item_changes
  for each row when (new.status = 'pending')
  execute function public.notify_item_change();

create trigger item_changes_notify_review
  after update of status on public.item_changes
  for each row when (old.status = 'pending' and new.status in ('approved', 'rejected'))
  execute function public.notify_item_change();
