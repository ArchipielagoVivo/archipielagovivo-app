-- =====================================================================
-- MAPA VIVO · ESQUEMA BASE (kit genérico)
--
-- Sirve para mapear cualquier cosa: personas, colectivos, puntos de
-- recogida, herramientas, fuentes, árboles… Cada instancia define:
--   · sus TIPOS de elemento y sus campos   → public.item_types
--   · su TERRITORIO                        → public.locations
-- Nada de este archivo es específico de un proyecto o un lugar.
-- =====================================================================

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;


-- ---------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------

create or replace function public.normalize_key(value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(value, ''))), '\s+', ' ', 'g'),
    ''
  );
$$;

-- Identificador: 8 letras mayúsculas sin caracteres confusos.
create or replace function public.generate_item_id()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  candidate text;
begin
  loop
    candidate := '';
    for i in 1..8 loop
      candidate := candidate || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.items where id = candidate);
  end loop;
  return candidate;
end;
$$;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- Equipo (administración y verificación)
-- ---------------------------------------------------------------------

create table public.staff (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null default 'verifier' check (role in ('admin', 'verifier')),
  name       text,
  created_at timestamptz not null default now()
);

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = auth.uid());
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and role = 'admin');
$$;


-- ---------------------------------------------------------------------
-- Tipos de elemento y sus campos
-- ---------------------------------------------------------------------
-- fields: lista de campos, cada uno así:
--   {
--     "key": "horario",              -- nombre interno (a-z, 0-9, _)
--     "label": "Horario",            -- texto visible
--     "type": "text",                -- text | textarea | url | email | phone | number |
--                                    -- date | select | multiselect | boolean | social
--     "options": ["Sí", "No"],       -- para select / multiselect
--     "required": false,
--     "public": true,                -- false = solo lo ve el equipo
--     "can_be_private": false,       -- quien da de alta puede ocultarlo
--     "submit": true,                -- false = no se pregunta en el formulario público
--     "section": "Qué es",           -- agrupa los campos en la ficha del mapa
--     "help": "…", "placeholder": "…"
--   }

create table public.item_types (
  slug                         text primary key check (slug ~ '^[a-z0-9][a-z0-9_-]{0,40}$'),
  label                        text not null,
  label_plural                 text,
  description                  text,
  icon                         text,
  color                        text not null default '#0f5c6e',
  sort                         int not null default 0,
  public_submission            boolean not null default true,
  requires_publication_consent boolean not null default true,
  -- 'public': sale en el mapa · 'staff': solo lo ve el equipo (p. ej. personas vulnerables)
  visibility                   text not null default 'public' check (visibility in ('public', 'staff')),
  -- Precisión máxima con la que se publica la ubicación de este tipo:
  -- 'exact' punto exacto · 'locality' municipio/barrio · 'area' zona · 'region' solo el territorio
  public_precision             text not null default 'exact'
                               check (public_precision in ('exact', 'locality', 'area', 'region')),
  fields                       jsonb not null default '[]'::jsonb check (jsonb_typeof(fields) = 'array'),
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now()
);

create trigger item_types_touch_updated_at
before update on public.item_types
for each row execute function public.touch_updated_at();


-- ---------------------------------------------------------------------
-- Ubicaciones (el territorio de cada instancia)
-- ---------------------------------------------------------------------
-- level: 'locality' (municipio, barrio…), 'area' (comarca, isla, provincia…)
--        o 'region' (todo el territorio; la fila is_default).
-- layer: capa del mapa en la que se agrupan.

create table public.locations (
  id         bigint generated always as identity primary key,
  label      text not null,
  label_key  text generated always as (public.normalize_key(label)) stored,
  area       text,
  locality   text,
  layer      text not null,
  level      text not null default 'locality' check (level in ('locality', 'area', 'region')),
  lat        double precision not null check (lat between -90 and 90),
  lon        double precision not null check (lon between -180 and 180),
  is_default boolean not null default false,
  unique (label_key)
);

create unique index locations_single_default on public.locations (is_default) where is_default;


-- ---------------------------------------------------------------------
-- Elementos del mapa
-- ---------------------------------------------------------------------

create table public.items (
  id                  text primary key default public.generate_item_id()
                      check (id ~ '^[A-Z0-9-]{4,32}$'),
  type                text not null references public.item_types (slug) on update cascade,
  name                text not null check (length(trim(name)) > 0),

  location_id         bigint references public.locations (id) on delete set null,
  location_text       text,
  area                text,
  locality            text,
  lat                 double precision check (lat between -90 and 90),
  lon                 double precision check (lon between -180 and 180),

  -- URL absoluta o ruta dentro del bucket item-images.
  img                 text,

  -- Campos propios del tipo (ver item_types.fields).
  data                jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),

  -- Claves que no se publican: 'location', 'img' o claves de data.
  private_fields      text[] not null default '{}',

  status              text not null default 'active'
                      check (status in ('active', 'hidden', 'archived')),
  verification_status text not null default 'pending'
                      check (verification_status in ('pending', 'verified', 'rejected')),
  verified_at         timestamptz,
  verified_by         uuid references auth.users (id) on delete set null,
  verification_notes  text,

  source              text not null default 'form',
  source_reference    text,
  contributor_name    text,
  contributor_email   text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index items_type_idx on public.items (type);
create index items_status_idx on public.items (status, verification_status);
create index items_location_idx on public.items (location_id);
create index items_data_idx on public.items using gin (data);

create trigger items_touch_updated_at
before update on public.items
for each row execute function public.touch_updated_at();

create or replace function public.stamp_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.verification_status is distinct from old.verification_status then
    if new.verification_status = 'verified' then
      new.verified_at := coalesce(new.verified_at, now());
      new.verified_by := coalesce(new.verified_by, auth.uid());
    else
      new.verified_at := null;
      new.verified_by := null;
    end if;
  end if;
  return new;
end;
$$;

create trigger items_stamp_verification
before update on public.items
for each row execute function public.stamp_verification();


-- ---------------------------------------------------------------------
-- Medios asociados (vídeos, galerías…)
-- ---------------------------------------------------------------------

create table public.item_media (
  id            bigint generated always as identity primary key,
  item_id       text not null references public.items (id) on delete cascade on update cascade,
  url           text not null,
  relation_type text not null default 'profile',
  is_primary    boolean not null default false,
  created_at    timestamptz not null default now()
);

create index item_media_item_idx on public.item_media (item_id);


-- ---------------------------------------------------------------------
-- Consentimientos (registro auditable)
-- ---------------------------------------------------------------------

create table public.consents (
  consent_id       bigint generated always as identity primary key,
  item_id          text not null references public.items (id) on delete cascade on update cascade,
  purpose          text not null,
  status           text not null check (status in ('granted', 'denied', 'withdrawn', 'unknown')),
  consent_version  text,
  consent_text     text,
  source           text not null default 'form',
  source_reference text,
  recorded_by      text,
  notes            text,
  granted_at       timestamptz not null default now(),
  withdrawn_at     timestamptz
);

create index consents_item_idx on public.consents (item_id, purpose);


-- ---------------------------------------------------------------------
-- Solicitudes de derechos (acceso, supresión…)
-- ---------------------------------------------------------------------

create table public.gdpr_requests (
  request_id        bigint generated always as identity primary key,
  item_id           text references public.items (id) on delete set null on update cascade,
  request_type      text not null check (request_type in ('access', 'erasure', 'rectification', 'objection')),
  status            text not null default 'received'
                    check (status in ('received', 'approved', 'completed', 'rejected')),
  contributor_email text,
  notes             text,
  request_date      timestamptz not null default now(),
  resolved_at       timestamptz
);


-- ---------------------------------------------------------------------
-- Ajustes de la instancia
-- ---------------------------------------------------------------------

create table public.settings (
  id              boolean primary key default true check (id),
  show_unverified boolean not null default true,
  consent_version text not null default '1.0',
  keepalive_at    timestamptz
);

insert into public.settings default values;


-- ---------------------------------------------------------------------
-- Datos públicos de un elemento
-- ---------------------------------------------------------------------
-- Solo las claves de data que el tipo declara públicas y que no se
-- marcaron como privadas.

create or replace function public.public_data(p_type text, p_data jsonb, p_private text[])
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb)
  from jsonb_each(p_data) d
  join public.item_types t on t.slug = p_type
  join lateral jsonb_array_elements(t.fields) f on f ->> 'key' = d.key
  where coalesce((f ->> 'public')::boolean, true)
    and not (d.key = any (coalesce(p_private, '{}')));
$$;


-- ---------------------------------------------------------------------
-- Vista pública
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
    and (s.show_unverified or i.verification_status = 'verified')
)
select
  b.id,
  b.type,
  b.name,
  case when b.precision = 'region' then null else coalesce(b.area, b.loc_area) end as area,
  case when b.precision in ('region', 'area') then null else coalesce(b.locality, b.loc_locality) end as locality,
  coalesce(b.loc_layer, b.def_layer) as layer,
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
  b.updated_at
from base b
where not b.requires_publication_consent
   or exists (
     select 1 from public.consents c
     where c.item_id = b.id
       and c.purpose = 'publication'
       and c.status = 'granted'
       and c.withdrawn_at is null
   );


-- ---------------------------------------------------------------------
-- Alta pública
-- ---------------------------------------------------------------------
--   select public.submit_item('{
--     "type": "punto-limpio",
--     "name": "…",
--     "location": "texto que coincide con locations.label",
--     "lat": 28.1, "lon": -15.4,            (opcional: punto exacto)
--     "img": "https://… o pending/<uuid>.webp",
--     "data": { "horario": "…" },           (claves de item_types.fields)
--     "private_fields": ["telefono"],
--     "contributor_name": "…", "contributor_email": "…",
--     "consents": { "publication": true, "contact": false },
--     "website_confirm": ""                  (trampa: debe ir vacío)
--   }'::jsonb)  → id

create or replace function public.submit_item(payload jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  t           public.item_types%rowtype;
  loc         public.locations%rowtype;
  new_id      text;
  clean_data  jsonb := '{}'::jsonb;
  field       jsonb;
  v           jsonb;
  allowed     text[];
  private_arr text[];
  img_value   text;
  lat_value   double precision;
  lon_value   double precision;
  version     text;
  c           record;
begin
  if coalesce(payload ->> 'website_confirm', '') <> '' then
    raise exception 'spam' using errcode = 'P0001';
  end if;

  select * into t from public.item_types where slug = payload ->> 'type' and public_submission;
  if not found then
    raise exception 'Tipo de elemento no válido' using errcode = '22023';
  end if;

  if public.normalize_key(payload ->> 'name') is null then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;

  if t.requires_publication_consent
     and coalesce((payload #>> '{consents,publication}')::boolean, false) is not true then
    raise exception 'Hace falta autorizar la publicación' using errcode = '22023';
  end if;

  if (payload ->> 'contributor_email') is not null and (
    select count(*) from public.items
    where lower(contributor_email) = lower(payload ->> 'contributor_email')
      and created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'Demasiadas altas seguidas, prueba más tarde' using errcode = 'P0001';
  end if;

  for field in select * from jsonb_array_elements(t.fields) loop
    v := payload -> 'data' -> (field ->> 'key');
    if v is not null and v <> 'null'::jsonb and v <> '""'::jsonb and v <> '[]'::jsonb then
      clean_data := clean_data || jsonb_build_object(field ->> 'key', v);
    elsif coalesce((field ->> 'required')::boolean, false) then
      raise exception 'Falta el campo obligatorio: %', field ->> 'label' using errcode = '22023';
    end if;
  end loop;

  select coalesce(array_agg(f ->> 'key'), '{}') into allowed
  from jsonb_array_elements(t.fields) f
  where coalesce((f ->> 'can_be_private')::boolean, false);
  allowed := allowed || array['location', 'img'];

  select coalesce(array_agg(value), '{}') into private_arr
  from jsonb_array_elements_text(coalesce(payload -> 'private_fields', '[]'::jsonb))
  where value = any (allowed);

  select * into loc from public.locations where label_key = public.normalize_key(payload ->> 'location');
  if not found then
    select * into loc from public.locations where is_default;
  end if;

  begin
    lat_value := (payload ->> 'lat')::double precision;
    lon_value := (payload ->> 'lon')::double precision;
  exception when others then
    lat_value := null; lon_value := null;
  end;
  if lat_value is null or lon_value is null
     or lat_value not between -90 and 90 or lon_value not between -180 and 180 then
    lat_value := null; lon_value := null;
  end if;

  img_value := nullif(trim(payload ->> 'img'), '');
  if img_value is not null and img_value !~ '^(https?://|pending/)' then
    img_value := null;
  end if;

  insert into public.items (
    type, name, location_id, location_text, area, locality, lat, lon, img,
    data, private_fields, status, verification_status, source,
    contributor_name, contributor_email
  ) values (
    t.slug, trim(payload ->> 'name'), loc.id, payload ->> 'location', loc.area, loc.locality,
    lat_value, lon_value, img_value,
    clean_data, private_arr, 'active', 'pending', 'form',
    payload ->> 'contributor_name', payload ->> 'contributor_email'
  )
  returning id into new_id;

  select consent_version into version from public.settings;

  for c in select key, value from jsonb_each(coalesce(payload -> 'consents', '{}'::jsonb)) loop
    if c.key ~ '^[a-z0-9_]{1,40}$' then
      insert into public.consents (item_id, purpose, status, consent_version, source)
      values (new_id, c.key,
              case when c.value = 'true'::jsonb then 'granted' else 'denied' end,
              version, 'form');
    end if;
  end loop;

  return new_id;
end;
$$;


-- Cercanía (solo equipo): elementos a menos de p_radius_m metros de otro,
-- opcionalmente de un tipo. Útil para emparejar (voluntariado a pie,
-- préstamos entre vecinas…). Usa el punto exacto si existe; si no, el de
-- su ubicación.
create or replace function public.items_near(p_item text, p_radius_m int default 2000, p_type text default null)
returns table (id text, type text, name text, distance_m int)
language sql
stable
security definer
set search_path = ''
as $$
  with pts as (
    select i.id, i.type, i.name,
           coalesce(i.lat, l.lat) as lat, coalesce(i.lon, l.lon) as lon, i.status
    from public.items i
    left join public.locations l on l.id = i.location_id
  ),
  me as (select * from pts where pts.id = p_item)
  select p.id, p.type, p.name,
         round(6371000 * 2 * asin(sqrt(
           power(sin(radians(p.lat - me.lat) / 2), 2) +
           cos(radians(me.lat)) * cos(radians(p.lat)) * power(sin(radians(p.lon - me.lon) / 2), 2)
         )))::int as distance_m
  from pts p, me
  where public.is_staff()
    and p.id <> me.id
    and p.status = 'active'
    and p.lat is not null and me.lat is not null
    and (p_type is null or p.type = p_type)
    and 6371000 * 2 * asin(sqrt(
           power(sin(radians(p.lat - me.lat) / 2), 2) +
           cos(radians(me.lat)) * cos(radians(p.lat)) * power(sin(radians(p.lon - me.lon) / 2), 2)
         )) <= p_radius_m
  order by distance_m;
$$;

revoke all on function public.items_near(text, int, text) from public, anon;
grant execute on function public.items_near(text, int, text) to authenticated;


-- Latido para que un proyecto gratuito de Supabase no se pause.
create or replace function public.keepalive()
returns timestamptz
language sql
volatile
security definer
set search_path = ''
as $$
  update public.settings set keepalive_at = now() returning keepalive_at;
$$;


-- ---------------------------------------------------------------------
-- Seguridad (RLS)
-- ---------------------------------------------------------------------

alter table public.staff         enable row level security;
alter table public.item_types    enable row level security;
alter table public.locations     enable row level security;
alter table public.items         enable row level security;
alter table public.item_media    enable row level security;
alter table public.consents      enable row level security;
alter table public.gdpr_requests enable row level security;
alter table public.settings      enable row level security;

create policy staff_self_read on public.staff
  for select to authenticated using (user_id = auth.uid() or public.is_staff());
create policy staff_admin_write on public.staff
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy item_types_public_read on public.item_types
  for select to anon, authenticated using (true);
create policy item_types_admin_write on public.item_types
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy locations_public_read on public.locations
  for select to anon, authenticated using (true);
create policy locations_admin_write on public.locations
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy items_staff on public.items
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy item_media_public_read on public.item_media
  for select to anon, authenticated
  using (exists (select 1 from public.public_items p where p.id = item_media.item_id));
create policy item_media_staff on public.item_media
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy consents_staff on public.consents
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy gdpr_staff on public.gdpr_requests
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

create policy settings_public_read on public.settings
  for select to anon, authenticated using (true);
create policy settings_admin_write on public.settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.public_items to anon, authenticated;
revoke all on function public.submit_item(jsonb) from public;
grant execute on function public.submit_item(jsonb) to anon, authenticated;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;


-- ---------------------------------------------------------------------
-- Imágenes
-- ---------------------------------------------------------------------
--   <id>/logo.<ext>        imagen publicada (la sube el equipo)
--   pending/<uuid>.<ext>   subida anónima desde el formulario (máx. 2 MB)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', true, 2097152,
        array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy item_images_anon_pending on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'item-images'
    and name ~ '^pending/[0-9a-f-]{36}\.(webp|jpe?g|png)$'
  );

create policy item_images_staff_all on storage.objects
  for all to authenticated
  using (bucket_id = 'item-images' and public.is_staff())
  with check (bucket_id = 'item-images' and public.is_staff());
