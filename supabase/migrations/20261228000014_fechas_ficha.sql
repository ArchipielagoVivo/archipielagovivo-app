-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Fechas de la ficha
--
-- La ficha del mapa enseña tres: creación (created_at), primera
-- verificación (first_verified_at) y última modificación
-- (content_updated_at).
--
-- updated_at no sirve para la última: cambia con cualquier retoque
-- interno. content_updated_at solo cambia cuando cambia lo que se
-- publica; editar un dato privado no la mueve.
-- verified_at se borra si la ficha vuelve a quedar pendiente;
-- first_verified_at se conserva.
-- =====================================================================

alter table public.items
  add column if not exists first_verified_at  timestamptz,
  add column if not exists content_updated_at timestamptz;

-- Fichas que ya existen. De las importadas se conserva la fecha que traían;
-- de las demás no consta cuándo cambió el contenido, así que se parte del alta.
-- Sin triggers, para no tocar updated_at ni lanzar avisos.
alter table public.items disable trigger user;
update public.items set
  first_verified_at  = coalesce(first_verified_at, verified_at),
  content_updated_at = coalesce(content_updated_at,
    case when source = 'import' then greatest(updated_at, created_at) else created_at end);
alter table public.items enable trigger user;

alter table public.items alter column content_updated_at set not null;

-- Lo que se ve de una ficha en el mapa, para saber si ha cambiado.
create or replace function public.published_content(i public.items)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'type', i.type,
    'name', i.name,
    'img', case when 'img' = any (i.private_fields) then null else i.img end,
    'location', case when 'location' = any (i.private_fields) then null
      else jsonb_build_array(i.location_id, i.area, i.locality, i.lat, i.lon) end,
    'data', public.public_data(i.type, i.data, i.private_fields)
  );
$$;

revoke all on function public.published_content(public.items) from public, anon;
grant execute on function public.published_content(public.items) to authenticated, service_role;

create or replace function public.stamp_item_dates()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.content_updated_at := coalesce(new.content_updated_at, new.created_at, now());
  else
    new.first_verified_at := coalesce(old.first_verified_at, new.first_verified_at);
    -- Una fecha puesta a propósito (importación) se respeta.
    if new.content_updated_at is not distinct from old.content_updated_at
       and public.published_content(new) is distinct from public.published_content(old) then
      new.content_updated_at := now();
    end if;
  end if;

  if new.first_verified_at is null and new.verification_status = 'verified' then
    new.first_verified_at := coalesce(new.verified_at, now());
  end if;
  return new;
end;
$$;

drop trigger if exists items_stamp_dates on public.items;
create trigger items_stamp_dates
before insert or update on public.items
for each row execute function public.stamp_item_dates();

-- La misma vista de siempre, con las dos fechas al final.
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
  b.updated_at,
  b.first_verified_at,
  b.content_updated_at
from base b
where not b.requires_publication_consent
   or exists (
     select 1 from public.consents c
     where c.item_id = b.id
       and c.purpose = 'publication'
       and c.status = 'granted'
       and c.withdrawn_at is null
   );
