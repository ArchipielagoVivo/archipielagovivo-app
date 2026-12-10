-- =====================================================================
-- MAPA VIVO · ESQUEMA BASE
-- Plantilla clonable: entidades, ubicaciones, consentimientos, equipo,
-- vista pública, alta pública (RPC) y almacenamiento de imágenes.
--
-- Nada de este archivo es específico de un territorio: el territorio
-- se define con las filas de public.locations (ver supabase/seed/).
-- =====================================================================

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;


-- ---------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------

-- Normaliza un texto para comparaciones: sin acentos, minúsculas, sin
-- espacios sobrantes.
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

-- Identificador de entidad: 8 letras mayúsculas sin caracteres confusos
-- (mismo formato que el sistema anterior, p. ej. PEGVALFW).
create or replace function public.generate_entity_id()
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
    exit when not exists (select 1 from public.entities where entity_id = candidate);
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
-- Ubicaciones (definen el territorio de cada instancia)
-- ---------------------------------------------------------------------
-- level:
--   'locality' → municipio, barrio, pueblo… (radio de dispersión pequeño)
--   'area'     → isla, comarca, provincia… (radio medio)
--   'region'   → todo el territorio (radio grande; suele ser is_default)
-- layer: capa del mapa en la que se muestran las entidades de esa ubicación.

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
-- Entidades
-- ---------------------------------------------------------------------

create table public.entities (
  entity_id            text primary key default public.generate_entity_id()
                       check (entity_id ~ '^[A-Z0-9-]{4,32}$'),

  registration_type    text,
  name                 text not null check (length(trim(name)) > 0),
  name_individual      text,
  format               text,
  category             text,
  tags                 text,
  mission              text,
  description          text,
  activity             text,
  audience             text,
  territory            text,
  founded              text,
  needs                text,
  offers               text,
  license              text,

  -- Ubicación
  location_id          bigint references public.locations (id) on delete set null,
  location_text        text,
  island               text,   -- área (isla, comarca…): nombre heredado del sistema anterior
  municipality         text,   -- localidad
  lat                  double precision check (lat between -90 and 90),
  lon                  double precision check (lon between -180 and 180),

  -- Imagen: URL absoluta o ruta dentro del bucket entity-images
  img                  text,

  -- Contacto y redes
  url                  text,
  email                text,
  phone                text,
  video                text,
  instagram            text,
  facebook             text,
  bsky                 text,
  linkedin             text,
  github               text,
  mastodon             text,
  pixelfed             text,
  telegram             text,
  threads              text,
  tiktok               text,
  whatsapp             text,
  x                    text,
  youtube              text,

  -- Campos que la propia entidad pidió no publicar (nombres de columna)
  private_fields       text[] not null default '{}',

  -- Publicación y verificación
  status               text not null default 'active'
                       check (status in ('active', 'hidden', 'archived')),
  verification_status  text not null default 'pending'
                       check (verification_status in ('pending', 'verified', 'rejected')),
  verified_at          timestamptz,
  verified_by          uuid references auth.users (id) on delete set null,
  verification_notes   text,

  -- Procedencia
  source               text not null default 'form',
  source_reference     text,
  contributor_creator  text,
  contributor_email    text,
  contributor_revision text,

  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index entities_status_idx on public.entities (status, verification_status);
create index entities_location_idx on public.entities (location_id);

create trigger entities_touch_updated_at
before update on public.entities
for each row execute function public.touch_updated_at();

-- Al marcar como verificada, guarda quién y cuándo.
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

create trigger entities_stamp_verification
before update on public.entities
for each row execute function public.stamp_verification();


-- ---------------------------------------------------------------------
-- Medios asociados (vídeos, galerías…)
-- ---------------------------------------------------------------------

create table public.entity_media (
  id            bigint generated always as identity primary key,
  entity_id     text not null references public.entities (entity_id) on delete cascade,
  url           text not null,
  relation_type text not null default 'map_profile',
  is_primary    boolean not null default false,
  created_at    timestamptz not null default now()
);

create index entity_media_entity_idx on public.entity_media (entity_id);


-- ---------------------------------------------------------------------
-- Consentimientos (registro auditable)
-- ---------------------------------------------------------------------

create table public.consents (
  consent_id       bigint generated always as identity primary key,
  entity_id        text not null references public.entities (entity_id) on delete cascade,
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

create index consents_entity_idx on public.consents (entity_id, purpose);


-- ---------------------------------------------------------------------
-- Solicitudes de derechos (RGPD: acceso, supresión…)
-- ---------------------------------------------------------------------

create table public.gdpr_requests (
  request_id        bigint generated always as identity primary key,
  entity_id         text references public.entities (entity_id) on delete set null,
  request_type      text not null check (request_type in ('access', 'erasure', 'rectification', 'objection')),
  status            text not null default 'received'
                    check (status in ('received', 'approved', 'completed', 'rejected')),
  contributor_email text,
  notes             text,
  request_date      timestamptz not null default now(),
  resolved_at       timestamptz
);


-- ---------------------------------------------------------------------
-- Ajustes de la instancia que afectan a los datos
-- ---------------------------------------------------------------------

create table public.settings (
  id                    boolean primary key default true check (id),
  show_unverified       boolean not null default true,  -- mostrar pendientes (con icono)
  consent_version       text not null default '1.0',
  keepalive_at          timestamptz
);

insert into public.settings default values;


-- ---------------------------------------------------------------------
-- Vista pública
-- ---------------------------------------------------------------------
-- Solo entidades activas, no rechazadas y (si la instancia lo pide)
-- verificadas. Cada campo listado en private_fields se devuelve nulo.
-- La vista se ejecuta con los permisos de su propietario, por eso anon
-- puede leerla sin poder leer la tabla.

create or replace view public.public_entities
with (security_barrier = true)
as
select
  e.entity_id,
  e.registration_type,
  case when 'name'        = any (e.private_fields) then null else e.name end        as name,
  case when 'format'      = any (e.private_fields) then null else e.format end      as format,
  case when 'category'    = any (e.private_fields) then null else e.category end    as category,
  case when 'tags'        = any (e.private_fields) then null else e.tags end        as tags,
  case when 'mission'     = any (e.private_fields) then null else e.mission end     as mission,
  case when 'description' = any (e.private_fields) then null else e.description end as description,
  case when 'activity'    = any (e.private_fields) then null else e.activity end    as activity,
  case when 'audience'    = any (e.private_fields) then null else e.audience end    as audience,
  case when 'territory'   = any (e.private_fields) then null else e.territory end   as territory,
  case when 'founded'     = any (e.private_fields) then null else e.founded end     as founded,
  case when 'needs'       = any (e.private_fields) then null else e.needs end       as needs,
  case when 'offers'      = any (e.private_fields) then null else e.offers end      as offers,
  e.license,
  -- Si la ubicación exacta es privada se publica la de su capa general.
  case when 'location' = any (e.private_fields) then null else coalesce(e.municipality, l.locality) end as municipality,
  coalesce(e.island, l.area) as island,
  coalesce(l.layer, d.layer) as layer,
  case when 'location' = any (e.private_fields) then 'region'
       else coalesce(l.level, 'region') end as location_level,
  case when 'location' = any (e.private_fields) then d.lat
       else coalesce(e.lat, l.lat, d.lat) end as lat,
  case when 'location' = any (e.private_fields) then d.lon
       else coalesce(e.lon, l.lon, d.lon) end as lon,
  case when 'img'       = any (e.private_fields) then null else e.img end       as img,
  case when 'url'       = any (e.private_fields) then null else e.url end       as url,
  case when 'email'     = any (e.private_fields) then null else e.email end     as email,
  case when 'phone'     = any (e.private_fields) then null else e.phone end     as phone,
  case when 'video'     = any (e.private_fields) then null else e.video end     as video,
  case when 'instagram' = any (e.private_fields) then null else e.instagram end as instagram,
  case when 'facebook'  = any (e.private_fields) then null else e.facebook end  as facebook,
  case when 'bsky'      = any (e.private_fields) then null else e.bsky end      as bsky,
  case when 'linkedin'  = any (e.private_fields) then null else e.linkedin end  as linkedin,
  case when 'github'    = any (e.private_fields) then null else e.github end    as github,
  case when 'mastodon'  = any (e.private_fields) then null else e.mastodon end  as mastodon,
  case when 'pixelfed'  = any (e.private_fields) then null else e.pixelfed end  as pixelfed,
  case when 'telegram'  = any (e.private_fields) then null else e.telegram end  as telegram,
  case when 'threads'   = any (e.private_fields) then null else e.threads end   as threads,
  case when 'tiktok'    = any (e.private_fields) then null else e.tiktok end    as tiktok,
  case when 'whatsapp'  = any (e.private_fields) then null else e.whatsapp end  as whatsapp,
  case when 'x'         = any (e.private_fields) then null else e.x end         as x,
  case when 'youtube'   = any (e.private_fields) then null else e.youtube end   as youtube,
  e.verification_status,
  e.verified_at,
  e.created_at,
  e.updated_at
from public.entities e
left join public.locations l on l.id = e.location_id
left join public.locations d on d.is_default
cross join public.settings s
where e.status = 'active'
  and e.verification_status <> 'rejected'
  and (s.show_unverified or e.verification_status = 'verified')
  -- Sin consentimiento de publicación vigente no se publica nada.
  and exists (
    select 1 from public.consents c
    where c.entity_id = e.entity_id
      and c.purpose = 'publication'
      and c.status = 'granted'
      and c.withdrawn_at is null
  );


-- ---------------------------------------------------------------------
-- Alta pública
-- ---------------------------------------------------------------------
-- Contrato acordado con el formulario de inscripción:
--   select public.submit_entity('{...}'::jsonb)  → entity_id
-- Campos: los mismos nombres que las columnas de entities, más
--   location (texto libre), email_public, contributor_email,
--   private_fields (array), consent_* (true/false) y el campo trampa
--   website_confirm, que debe venir vacío.

create or replace function public.submit_entity(payload jsonb)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  new_id      text;
  loc         public.locations%rowtype;
  version     text;
  consent_key text;
  private_arr text[];
  img_value   text;
begin
  if coalesce(payload ->> 'website_confirm', '') <> '' then
    raise exception 'spam' using errcode = 'P0001';
  end if;

  if public.normalize_key(payload ->> 'name') is null then
    raise exception 'El nombre es obligatorio' using errcode = '22023';
  end if;

  if coalesce((payload ->> 'consent_publication')::boolean, false) is not true then
    raise exception 'Hace falta autorizar la publicación' using errcode = '22023';
  end if;

  -- Límite sencillo contra altas masivas: 5 por correo y hora.
  if (payload ->> 'contributor_email') is not null and (
    select count(*) from public.entities
    where lower(contributor_email) = lower(payload ->> 'contributor_email')
      and created_at > now() - interval '1 hour'
  ) >= 5 then
    raise exception 'Demasiadas altas seguidas, prueba más tarde' using errcode = 'P0001';
  end if;

  select * into loc from public.locations
  where label_key = public.normalize_key(payload ->> 'location');
  if not found then
    select * into loc from public.locations where is_default;
  end if;

  select coalesce(array_agg(value), '{}') into private_arr
  from jsonb_array_elements_text(coalesce(payload -> 'private_fields', '[]'::jsonb));

  -- Solo se aceptan imágenes externas http(s) o subidas a pending/.
  img_value := nullif(trim(payload ->> 'img'), '');
  if img_value is not null and img_value !~ '^(https?://|pending/)' then
    img_value := null;
  end if;

  insert into public.entities (
    registration_type, name, name_individual, format, category, tags, mission,
    description, activity, audience, territory, founded, needs, offers,
    location_id, location_text, island, municipality,
    img, url, email, phone, video,
    instagram, facebook, bsky, linkedin, github, mastodon, pixelfed,
    telegram, threads, tiktok, whatsapp, x, youtube,
    private_fields, status, verification_status, source,
    contributor_creator, contributor_email
  ) values (
    payload ->> 'registration_type', trim(payload ->> 'name'), payload ->> 'name_individual',
    payload ->> 'format', payload ->> 'category', payload ->> 'tags', payload ->> 'mission',
    payload ->> 'description', payload ->> 'activity', payload ->> 'audience',
    payload ->> 'territory', payload ->> 'founded', payload ->> 'needs', payload ->> 'offers',
    loc.id, payload ->> 'location', loc.area, loc.locality,
    img_value, payload ->> 'url', coalesce(payload ->> 'email_public', payload ->> 'email'),
    payload ->> 'phone', payload ->> 'video',
    payload ->> 'instagram', payload ->> 'facebook', payload ->> 'bsky', payload ->> 'linkedin',
    payload ->> 'github', payload ->> 'mastodon', payload ->> 'pixelfed', payload ->> 'telegram',
    payload ->> 'threads', payload ->> 'tiktok', payload ->> 'whatsapp', payload ->> 'x',
    payload ->> 'youtube',
    private_arr, 'active', 'pending', 'form',
    payload ->> 'contributor_creator', payload ->> 'contributor_email'
  )
  returning entity_id into new_id;

  select consent_version into version from public.settings;

  foreach consent_key in array array['publication', 'accuracy', 'contact', 'whatsapp', 'newsletter', 'youtube'] loop
    if payload ? ('consent_' || consent_key) then
      insert into public.consents (entity_id, purpose, status, consent_version, source)
      values (
        new_id,
        consent_key,
        case when coalesce((payload ->> ('consent_' || consent_key))::boolean, false)
             then 'granted' else 'denied' end,
        version,
        'form'
      );
    end if;
  end loop;

  return new_id;
end;
$$;


-- Latido semanal: lo llama la GitHub Action keepalive para que un
-- proyecto gratuito de Supabase no se pause por inactividad.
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
alter table public.locations     enable row level security;
alter table public.entities      enable row level security;
alter table public.entity_media  enable row level security;
alter table public.consents      enable row level security;
alter table public.gdpr_requests enable row level security;
alter table public.settings      enable row level security;

-- Equipo: cada persona ve su fila; admin gestiona todo.
create policy staff_self_read on public.staff
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy staff_admin_write on public.staff
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Ubicaciones: lectura pública (el formulario las lista); escritura admin.
create policy locations_public_read on public.locations
  for select to anon, authenticated using (true);
create policy locations_admin_write on public.locations
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Entidades, medios, consentimientos y RGPD: solo el equipo.
create policy entities_staff on public.entities
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy entity_media_public_read on public.entity_media
  for select to anon, authenticated
  using (exists (select 1 from public.public_entities p where p.entity_id = entity_media.entity_id));
create policy entity_media_staff on public.entity_media
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy consents_staff on public.consents
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy gdpr_staff on public.gdpr_requests
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- Ajustes: lectura pública, escritura admin.
create policy settings_public_read on public.settings
  for select to anon, authenticated using (true);
create policy settings_admin_write on public.settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

grant select on public.public_entities to anon, authenticated;
revoke all on function public.submit_entity(jsonb) from public;
grant execute on function public.submit_entity(jsonb) to anon, authenticated;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;


-- ---------------------------------------------------------------------
-- Almacenamiento de imágenes
-- ---------------------------------------------------------------------
-- Bucket público entity-images:
--   <entity_id>/logo.webp   → imagen publicada (la sube el equipo)
--   pending/<uuid>.<ext>    → subida anónima desde el formulario (máx 2 MB)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('entity-images', 'entity-images', true, 2097152,
        array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy entity_images_anon_pending on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'entity-images'
    and name ~ '^pending/[0-9a-f-]{36}\.(webp|jpe?g|png)$'
  );

create policy entity_images_staff_all on storage.objects
  for all to authenticated
  using (bucket_id = 'entity-images' and public.is_staff())
  with check (bucket_id = 'entity-images' and public.is_staff());
