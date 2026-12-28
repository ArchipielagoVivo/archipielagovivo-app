-- =====================================================================
-- ARCHIPIÉLAGO VIVO · FICHAS DE OFICIO: LAS AÑADE EL EQUIPO DESDE UN EXCEL
--
-- El equipo reúne información pública de una entidad y la sube sin
-- consultarla antes. Esa ficha:
--
--   · Sale en el mapa con el icono de Archipiélago Vivo (added_by_team), no
--     con el reloj de «pendiente», y sin necesidades ni ofertas.
--   · No tiene ningún permiso: ni boletín, ni bienvenida, ni menciones, ni TV.
--   · Tiene un enlace propio (team_item_links) para que la entidad la revise,
--     la haga suya o la borre, sin crear cuenta.
--   · Al hacerla suya pasa a ser una ficha normal, pendiente de verificar.
--     Si guarda sin dar permiso de publicación, deja de salir.
--   · Si se borra, no vuelve a entrar con otro Excel (import_blocks).
-- =====================================================================

-- null: ficha normal · 'unclaimed': la añadió el equipo y nadie ha respondido
-- 'claimed': la entidad la hizo suya · 'declined': respondió sin dar permiso
alter table public.items add column team_state text
  check (team_state in ('unclaimed', 'claimed', 'declined'));

alter table public.settings
  add column show_team_added boolean not null default true,
  add column team_mail_subject text,
  add column team_mail_body text;

update public.settings set
  team_mail_subject = '{name} ya está en el mapa de Archipiélago Vivo',
  team_mail_body = $mail$Hola:

Les escribimos de Archipiélago Vivo, un mapa colaborativo de las personas, los colectivos y los proyectos que cuidan, transforman y sostienen Canarias.

Hemos añadido **{name}** al mapa de oficio, es decir, sin que ustedes se hayan inscrito. Consideramos que lo que hacen es tan importante y representativo que este mapa no podría funcionar sin ustedes.

La ficha la preparó nuestro equipo con información que ya era pública. Por eso lleva un pequeño icono de Archipiélago Vivo, que indica que la añadimos nosotros.

## Qué hemos publicado
{data}

La información salió de: {source}

## Qué pueden hacer
- **Aceptarla**, si está bien así. Pasa a ser suya y quitamos el icono.
- **Completarla**, para corregir algo o contar más.
- **Eliminarla**, si prefieren no estar. La borramos y no volveremos a añadirla.

Todo se hace desde este enlace, que es solo para ustedes. No hace falta crear una cuenta:

[Ver nuestra ficha]({link})

Si no hacen nada, la ficha seguirá en el mapa como está ahora.

No les escribiremos más sobre esto, salvo que pidan de nuevo su enlace. Su dirección de correo no se muestra en el mapa. Aquí explicamos [cómo cuidamos los datos]({privacy_url}). Para cualquier duda, respondan a este correo.

Un saludo,
El equipo de Archipiélago Vivo$mail$
where id;


-- ---------------------------------------------------------------------
-- Enlace propio de cada ficha y correo enviado
-- ---------------------------------------------------------------------

create table public.team_item_links (
  item_id text primary key references public.items (id) on delete cascade on update cascade,
  token   uuid not null unique default gen_random_uuid(),
  sent_at timestamptz,
  sent_to text,
  sent_by uuid references auth.users (id) on delete set null,
  -- Veces que la entidad ha pedido el enlace desde su ficha del mapa.
  requests     int not null default 0,
  requested_at timestamptz
);
alter table public.team_item_links enable row level security;
create policy team_item_links_staff_read on public.team_item_links
  for select to authenticated using (public.is_staff());
revoke all on public.team_item_links from anon, authenticated;
-- El equipo ve a quién se ha escrito, pero no el enlace, que es de la entidad.
grant select (item_id, sent_at, sent_to) on public.team_item_links to authenticated;
grant all on public.team_item_links to service_role;


-- ---------------------------------------------------------------------
-- Reconocer una entidad: duplicados y fichas borradas
-- ---------------------------------------------------------------------

create or replace function public.item_keys(p_name text, p_email text, p_data jsonb)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct k.kind || ':' || k.v), '{}')
  from (
    select 'name' as kind,
           nullif(regexp_replace(public.normalize_key(p_name), '[^a-z0-9]+', '', 'g'), '') as v
    union all
    select 'email', nullif(lower(btrim(e)), '')
    from unnest(array[p_email, p_data ->> 'email']) e
    union all
    -- «https://www.ejemplo.org/», «ejemplo.org» y «@ejemplo» son lo mismo.
    select x.key, nullif(btrim(regexp_replace(regexp_replace(regexp_replace(lower(btrim(p_data ->> x.key)),
             '^https?://', ''), '^(www|m|es-es)\.', ''), '[?#].*$', ''), '/@ '), '')
    from (values ('url')) x(key)
    union all
    select x.key, nullif(btrim(regexp_replace(regexp_replace(regexp_replace(lower(btrim(p_data ->> x.key)),
             '^https?://', ''), '^([a-z-]+\.)?(instagram|facebook)\.com/', ''), '[?#].*$', ''), '/@ '), '')
    from (values ('instagram'), ('facebook')) x(key)
  ) k
  where k.v is not null;
$$;

create or replace function public.hash_keys(p_keys text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(encode(sha256(convert_to(k, 'UTF8')), 'hex')), '{}') from unnest(p_keys) k;
$$;

-- Solo huellas: no se guarda el nombre ni el correo de quien pidió el borrado.
create table public.import_blocks (
  hash       text primary key,
  created_at timestamptz not null default now()
);
alter table public.import_blocks enable row level security;
revoke all on public.import_blocks from anon, authenticated;
grant all on public.import_blocks to service_role;


-- ---------------------------------------------------------------------
-- Entrada desde el Excel
-- ---------------------------------------------------------------------
-- p_items: [{ id, name, location, data, contributor_email, source_reference,
--              verification_notes, allow_duplicate }]
-- → { items: [{ id, result, detail }] }
--   result: imported · duplicate · blocked · error
-- No admite permisos, estados ni tipos: los pone esta función.

create or replace function public.import_team_items(p_items jsonb, p_dry_run boolean default true)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r       jsonb;
  results jsonb := '[]'::jsonb;
  new_id  text;
  loc     public.locations%rowtype;
  t       public.item_types%rowtype;
  clean   jsonb;
  keys    text[];
  twin    text;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede añadir entidades' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 500 then
    raise exception 'La lista no es válida: como mucho, 500 entidades cada vez' using errcode = '22023';
  end if;
  select * into strict t from public.item_types where slug = 'entidad';

  begin
    for r in select * from jsonb_array_elements(p_items) loop
      new_id := upper(btrim(r ->> 'id'));
      begin
        if coalesce(btrim(r ->> 'source_reference'), '') !~* '^https?://' then
          raise exception 'Falta el enlace de donde salió la información';
        end if;

        -- Lo que necesita u ofrece solo puede decirlo la entidad.
        select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) into clean
        from jsonb_each(r -> 'data') d
        where d.key not in ('needs', 'offers')
          and exists (select 1 from jsonb_array_elements(t.fields) f where f ->> 'key' = d.key);

        keys := public.item_keys(r ->> 'name', r ->> 'contributor_email', clean);
        if exists (select 1 from public.import_blocks where hash = any (public.hash_keys(keys))) then
          results := results || jsonb_build_object('id', new_id, 'result', 'blocked');
          continue;
        end if;
        if not coalesce((r ->> 'allow_duplicate')::boolean, false) then
          select i.name || ', ' || i.id into twin from public.items i
          where public.item_keys(i.name, i.contributor_email, i.data) && keys
          limit 1;
          if found then
            results := results || jsonb_build_object('id', new_id, 'result', 'duplicate', 'detail', twin);
            continue;
          end if;
        end if;

        select * into loc from public.locations
        where label_key = public.normalize_key(r ->> 'location');
        if not found then
          raise exception 'No existe la ubicación «%»', r ->> 'location';
        end if;

        insert into public.items (
          id, type, name, location_id, location_text, area, locality, data,
          status, verification_status, verification_notes,
          source, source_reference, contributor_email, team_state
        ) values (
          new_id, t.slug, btrim(r ->> 'name'), loc.id, loc.label, loc.area, loc.locality, clean,
          'active', 'pending', r ->> 'verification_notes',
          'team', btrim(r ->> 'source_reference'),
          nullif(lower(btrim(r ->> 'contributor_email')), ''), 'unclaimed'
        );
        insert into public.team_item_links (item_id) values (new_id);
        results := results || jsonb_build_object('id', new_id, 'result', 'imported');
      exception when others then
        -- Solo se pierde esta fila; las demás siguen.
        results := results || jsonb_build_object('id', new_id, 'result', 'error', 'detail', sqlerrm);
      end;
    end loop;

    if p_dry_run then
      raise exception 'ensayo' using errcode = 'AV001';
    end if;
  exception when sqlstate 'AV001' then
    null; -- el ensayo se deshace; el resultado se conserva
  end;

  return jsonb_build_object('items', results);
end;
$$;

-- Lo que entra desde el Excel no es una inscripción: no avisa a nadie.
drop trigger if exists items_notify_verifiers on public.items;
create trigger items_notify_verifiers
  after insert on public.items
  for each row when (new.source is distinct from 'import' and new.source is distinct from 'team')
  execute function public.notify_verifiers_on_insert();


-- ---------------------------------------------------------------------
-- La entidad responde
-- ---------------------------------------------------------------------
-- Al guardar en «Mi ficha» siempre se confirma que la información es
-- correcta («accuracy»); el permiso de publicación va aparte.

create or replace function public.answer_team_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.items
     set team_state = case when new.purpose = 'publication' and new.status = 'granted'
                           then 'claimed' else 'declined' end
   where id = new.item_id
     and team_state in ('unclaimed', 'declined');
  return new;
end;
$$;

create trigger consents_answer_team_item
  after insert on public.consents
  for each row when (new.purpose in ('publication', 'accuracy'))
  execute function public.answer_team_item();

-- Cuando la hacen suya, el equipo recibe el mismo aviso que con una inscripción.
create trigger items_notify_claimed
  after update of team_state on public.items
  for each row when (new.team_state = 'claimed' and old.team_state is distinct from 'claimed')
  execute function public.notify_verifiers_on_insert();


-- La ficha tal como la ve quien la lleva. Uso interno.
create or replace function public.owner_item(p_item text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id,
    'type', i.type,
    'name', i.name,
    'status', i.status,
    'team_state', i.team_state,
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
  )
  from public.items i
  left join public.locations l on l.id = i.location_id
  where i.id = p_item;
$$;

create or replace function public.my_items()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.owner_item(i.id) order by i.name), '[]'::jsonb)
  from public.items i
  where lower(btrim(i.contributor_email)) = public.session_email();
$$;

-- Con el enlace propio, submit_item_change trata a quien lo abre como a quien
-- lleva la ficha. Solo lo pone save_team_item, y solo dentro de su transacción.
create or replace function public.session_email()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(current_setting('av.link_email', true), ''),
    (select nullif(lower(btrim(u.email)), '')
     from auth.users u
     where u.id = auth.uid() and u.email_confirmed_at is not null));
$$;

-- El enlace vale hasta que el equipo verifica la ficha; después se entra
-- con el correo en «Mi ficha».
create or replace function public.team_item_by_token(p_token uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
  from public.team_item_links k
  join public.items i on i.id = k.item_id
  where k.token = p_token and i.verification_status = 'pending';
$$;

create or replace function public.team_item(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.owner_item(i.id) || jsonb_build_object('source_reference', i.source_reference)
  from public.items i where i.id = public.team_item_by_token(p_token);
$$;

create or replace function public.save_team_item(p_token uuid, payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it  public.items%rowtype;
  res jsonb;
begin
  select * into it from public.items where id = public.team_item_by_token(p_token);
  if not found or it.contributor_email is null then
    raise exception 'Este enlace ya no sirve' using errcode = '42501';
  end if;
  perform set_config('av.link_email', lower(btrim(it.contributor_email)), true);
  res := public.submit_item_change(it.id, payload);
  perform set_config('av.link_email', '', true);
  return res;
end;
$$;

-- Quien llega desde el mapa puede pedir el enlace. Como mucho una vez al día y
-- tres en total, para que nadie lo use para molestar a la entidad.
create or replace function public.request_team_item_link(p_item text)
returns table (email text, token uuid, name text)
language sql
volatile
security definer
set search_path = ''
as $$
  update public.team_item_links k
     set requests = k.requests + 1, requested_at = now()
    from public.items i
   where i.id = p_item and k.item_id = i.id
     and i.team_state in ('unclaimed', 'declined')
     and i.verification_status = 'pending'
     and i.contributor_email is not null
     and k.requests < 3
     and (k.requested_at is null or k.requested_at < now() - interval '1 day')
  returning i.contributor_email, k.token, i.name;
$$;

-- Borrado definitivo. Lo llama la función team-items después de quitar la
-- imagen; aquí queda la huella para que no vuelva a entrar.
create or replace function public.delete_team_item(p_item text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it public.items%rowtype;
begin
  select * into it from public.items where id = p_item and team_state is not null for update;
  if not found then return false; end if;
  insert into public.import_blocks (hash)
  select unnest(public.hash_keys(public.item_keys(it.name, it.contributor_email, it.data)))
  on conflict do nothing;
  delete from public.items where id = it.id;
  return true;
end;
$$;

revoke all on function public.item_keys(text, text, jsonb), public.hash_keys(text[]),
  public.answer_team_item(), public.owner_item(text), public.session_email(),
  public.team_item_by_token(uuid), public.delete_team_item(text), public.request_team_item_link(text),
  public.my_items(), public.import_team_items(jsonb, boolean),
  public.team_item(uuid), public.save_team_item(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.my_items(), public.import_team_items(jsonb, boolean) to authenticated;
grant execute on function public.team_item(uuid), public.save_team_item(uuid, jsonb) to anon, authenticated;
grant execute on function public.team_item_by_token(uuid), public.delete_team_item(text),
  public.request_team_item_link(text) to service_role;


-- ---------------------------------------------------------------------
-- La vista pública, con added_by_team al final. Lo demás no cambia.
-- ---------------------------------------------------------------------

create or replace view public.public_items
with (security_barrier = true)
as
with base as (
  select
    i.*,
    t.public_precision,
    t.requires_publication_consent,
    l.layer as loc_layer, l.level as loc_level, l.lat as loc_lat, l.lon as loc_lon,
    l.area as loc_area, l.locality as loc_locality,
    d.layer as def_layer, d.lat as def_lat, d.lon as def_lon,
    -- Nivel de precisión efectivo: el más prudente entre el del tipo y lo que pidió quien dio de alta.
    case
      when 'location' = any (i.private_fields) or t.public_precision = 'region' then 'region'
      when t.public_precision = 'area' then 'area'
      when t.public_precision = 'locality' then 'locality'
      else 'exact'
    end as precision
  from public.items i
  join public.item_types t on t.slug = i.type and t.visibility = 'public'
  left join public.locations l on l.id = i.location_id
  left join public.locations d on d.is_default
  cross join public.settings s
  where i.status = 'active'
    and i.verification_status <> 'rejected'
    and case when i.team_state = 'unclaimed' then s.show_team_added
             else s.show_unverified or i.verification_status = 'verified' end
)
select
  b.id,
  b.type,
  b.name,
  case when b.precision = 'region' then null else coalesce(b.area, b.loc_area) end as area,
  case when b.precision in ('region', 'area') then null else coalesce(b.locality, b.loc_locality) end as locality,
  case when b.precision = 'region' then b.def_layer else coalesce(b.loc_layer, b.def_layer) end as layer,
  case
    when b.precision = 'region' then 'region'
    when b.precision = 'exact' and b.lat is not null and b.lon is not null then 'exact'
    when b.precision = 'area' and b.loc_level = 'locality' then 'area'
    else coalesce(b.loc_level, 'region')
  end as location_level,
  -- Con precisión 'area' se publica el punto de la ubicación (sin dispersión fina);
  -- el mapa dispersa según location_level.
  case
    when b.precision = 'region' then b.def_lat
    when b.precision = 'exact' then coalesce(b.lat, b.loc_lat, b.def_lat)
    else coalesce(b.loc_lat, b.def_lat)
  end as lat,
  case
    when b.precision = 'region' then b.def_lon
    when b.precision = 'exact' then coalesce(b.lon, b.loc_lon, b.def_lon)
    else coalesce(b.loc_lon, b.def_lon)
  end as lon,
  case when 'img' = any (b.private_fields) then null else b.img end as img,
  public.public_data(b.type, b.data, b.private_fields) as data,
  b.verification_status,
  b.verified_at,
  b.created_at,
  b.updated_at,
  b.first_verified_at,
  b.content_updated_at,
  coalesce(b.team_state = 'unclaimed', false) as added_by_team
from base b
where not b.requires_publication_consent
   or b.team_state = 'unclaimed'
   or exists (
     select 1 from public.consents c
     where c.item_id = b.id
       and c.purpose = 'publication'
       and c.status = 'granted'
       and c.withdrawn_at is null
   );
