-- =====================================================================
-- ARCHIPIÉLAGO VIVO · La ficha publica solo lo que se marca como público
--
-- Antes se marcaba lo que NO se publicaba (private_fields). Ahora se marca
-- lo que SÍ (public_fields) y todo lo demás es privado, también un campo que
-- se añada en el futuro:
--   · items.public_fields: lo que se publica. Además de las claves de los
--     campos del tipo: 'img' (imagen), 'location' (municipio y punto) e
--     'island' (isla).
--   · items.private_fields se sigue usando en el resto del sistema (vista
--     pública, bienvenidas, correos…). Un trigger lo mantiene completo:
--     todo lo que no está en public_fields.
--   · Fijo: nombre y tipo, que no son campos. La isla se publica siempre en
--     las fichas nuevas; solo la tienen oculta las fichas antiguas que
--     marcaron la ubicación como privada (así se veían hasta ahora).
-- Las fichas existentes se ven exactamente igual que antes.
-- =====================================================================

alter table public.items add column if not exists public_fields text[];

-- Todas las claves de una ficha que pueden ser públicas o privadas.
create or replace function public.item_privacy_keys(p_type text, p_data jsonb)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(distinct k order by k), '{}')
  from (
    select unnest(array['img', 'location', 'island']) as k
    union
    select f ->> 'key' from public.item_types t, jsonb_array_elements(t.fields) f
     where t.slug = p_type and f ->> 'key' is not null
    union
    select jsonb_object_keys(case when jsonb_typeof(p_data) = 'object' then p_data else '{}'::jsonb end)
  ) x;
$$;

-- Las que hoy se pueden publicar: las tres fijas y los campos del tipo. Una
-- clave de data que el tipo aún no declara no cuenta: si el tipo la añade
-- después, nace privada.
create or replace function public.item_declared_keys(p_type text)
returns text[]
language sql
stable
set search_path = ''
as $$
  select array['img', 'location', 'island'] || coalesce(array(
    select f ->> 'key' from public.item_types t, jsonb_array_elements(t.fields) f
     where t.slug = p_type and f ->> 'key' is not null), '{}');
$$;

create or replace function public.sync_item_privacy()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  keys text[] := public.item_privacy_keys(new.type, new.data);
  pub  text[];
begin
  if tg_op = 'INSERT' then
    if new.public_fields is not null then
      pub := new.public_fields;
    else
      -- Quien solo manda private_fields (importación, versiones antiguas):
      -- es público lo que no está marcado como privado, como antes.
      pub := array(select k from unnest(public.item_declared_keys(new.type)) k
                    where not (k = any (coalesce(new.private_fields, '{}')))
                      and not (k = 'island' and 'location' = any (coalesce(new.private_fields, '{}'))));
    end if;
  elsif new.public_fields is distinct from old.public_fields then
    pub := coalesce(new.public_fields, '{}');
  elsif new.private_fields is distinct from old.private_fields then
    -- Cambio por la vía antigua: lo que pasa a privado deja de ser público y
    -- lo que deja de ser privado pasa a público. Nada más.
    pub := array(
      select k from unnest(coalesce(old.public_fields, '{}')) k
       where not (k = any (coalesce(new.private_fields, '{}')))
      union
      select k from unnest(coalesce(old.private_fields, '{}')) k
       where not (k = any (coalesce(new.private_fields, '{}'))));
  else
    pub := coalesce(old.public_fields, '{}');
  end if;

  new.public_fields := array(select distinct k from unnest(pub) k where k = any (keys) order by k);
  new.private_fields := array(select k from unnest(keys) k
                               where not (k = any (new.public_fields)) order by k);
  return new;
end;
$$;

-- Va antes que items_stamp_dates (orden alfabético), que compara lo publicado.
drop trigger if exists items_privacy_sync on public.items;
create trigger items_privacy_sync
before insert or update on public.items
for each row execute function public.sync_item_privacy();

-- Puesta al día de las fichas existentes: lo público es lo que no era
-- privado; con la ubicación privada, tampoco la isla (así se veían).
-- Sin tocar updated_at ni las fechas de la ficha.
alter table public.items disable trigger user;
update public.items i
   set public_fields = array(
         select distinct k from unnest(public.item_declared_keys(i.type)) k
          where not (k = any (coalesce(i.private_fields, '{}')))
            and not (k = 'island' and 'location' = any (coalesce(i.private_fields, '{}')))
          order by k);
update public.items i
   set private_fields = array(
         select k from unnest(public.item_privacy_keys(i.type, i.data)) k
          where not (k = any (i.public_fields)) order by k);
alter table public.items enable trigger user;

alter table public.items alter column public_fields set default '{}';
alter table public.items alter column public_fields set not null;

-- Si un tipo gana campos, en sus fichas nacen privados.
create or replace function public.items_privacy_on_type_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.fields is distinct from old.fields then
    update public.items set public_fields = public_fields where type = new.slug;
  end if;
  return new;
end;
$$;

revoke all on function public.items_privacy_on_type_change() from public;

drop trigger if exists item_types_privacy on public.item_types;
create trigger item_types_privacy
after update of fields on public.item_types
for each row execute function public.items_privacy_on_type_change();


-- Vista pública: la isla oculta lleva a «solo territorio»; el municipio
-- oculto deja solo la isla, con el punto de la isla (no el del municipio).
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
    ia.lat as isl_lat, ia.lon as isl_lon,
    case
      when 'island' = any (i.private_fields) or t.public_precision = 'region' then 'region'
      when 'location' = any (i.private_fields) or t.public_precision = 'area' then 'area'
      when t.public_precision = 'locality' then 'locality'
      else 'exact'
    end as precision
  from public.items i
  join public.item_types t on t.slug = i.type and t.visibility = 'public'
  left join public.locations l on l.id = i.location_id
  left join public.locations d on d.is_default
  -- Punto de la isla, para cuando solo se publica la isla.
  left join lateral (
    select a.lat, a.lon from public.locations a
     where a.level = 'area' and a.area = coalesce(i.area, l.area)
     order by a.id limit 1
  ) ia on true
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
    when b.precision = 'area' and 'location' = any (b.private_fields) then coalesce(b.isl_lat, b.loc_lat, b.def_lat)
    else coalesce(b.loc_lat, b.def_lat)
  end as lat,
  case
    when b.precision = 'region' then b.def_lon
    when b.precision = 'exact' then coalesce(b.lon, b.loc_lon, b.def_lon)
    when b.precision = 'area' and 'location' = any (b.private_fields) then coalesce(b.isl_lon, b.loc_lon, b.def_lon)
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
    'island', case when 'island' = any (i.private_fields) then null else i.area end,
    'location', case when 'location' = any (i.private_fields) or 'island' = any (i.private_fields) then null
      else jsonb_build_array(i.location_id, i.area, i.locality, i.lat, i.lon) end,
    'data', public.public_data(i.type, i.data, i.private_fields)
  );
$$;

-- Bienvenidas: el lugar sigue la misma regla que la vista.
create or replace function public.build_welcome_text_with(e public.items, tpl text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  s     public.settings%rowtype;
  place text;
  prec  text := 'region';
  url   text;
  txt   text;
  k     text;
  v     text;
begin
  select * into s from public.settings;

  select case
           when 'island' = any (e.private_fields) or t.public_precision = 'region' then 'region'
           when 'location' = any (e.private_fields) or t.public_precision = 'area' then 'area'
           else 'locality'
         end
    into prec
    from public.item_types t where t.slug = e.type;
  prec := coalesce(prec, 'region');

  select nullif(concat_ws(', ',
           case when prec in ('region', 'area') then null else coalesce(e.locality, l.locality) end,
           case when prec = 'region' then null else coalesce(e.area, l.area) end), '')
    into place
    from (select 1) x
    left join public.locations l on l.id = e.location_id;

  url := case
    when s.public_map_url is null then ''
    else rtrim(s.public_map_url, '/') || '/?item=' || e.id
  end;

  txt := coalesce(tpl, '');
  txt := replace(txt, '{name}', coalesce(e.name, ''));
  txt := replace(txt, '{place_suffix}', case when place is null then '' else ' (' || place || ')' end);
  txt := replace(txt, '{place}', coalesce(place, ''));
  txt := replace(txt, '{type}',
    coalesce((select t.label from public.item_types t where t.slug = e.type), ''));
  -- {campo} de data, salvo si es privado: {mission}, {horario}, …
  for k, v in select key, value from jsonb_each_text(coalesce(e.data, '{}'::jsonb)) loop
    txt := replace(txt, '{' || k || '}',
      case when k = any (e.private_fields) then '' else coalesce(v, '') end);
  end loop;
  txt := replace(txt, '{map_url}', url);
  -- Claves de la plantilla sin valor quedan vacías.
  txt := regexp_replace(txt, '\{[a-z_]+\}', '', 'g');

  -- Limpia líneas vacías repetidas si falta algún dato.
  txt := regexp_replace(txt, E'\\n{3,}', E'\n\n', 'g');
  return btrim(txt);
end;
$$;


-- Inscripción: el formulario manda public_fields (lo marcado). La isla va
-- siempre. Sin public_fields (una página antigua en caché), como antes.
create or replace function public.submit_item(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id text;
  c record;
  txt text;
begin
  new_id := public.submit_item_core(payload);

  if jsonb_typeof(payload -> 'public_fields') = 'array' then
    update public.items
       set public_fields = array(
             select distinct k from (
               select jsonb_array_elements_text(payload -> 'public_fields') as k
               union select 'island') x
              where k ~ '^[a-z0-9_]{1,40}$')
     where id = new_id;
  end if;

  if jsonb_typeof(payload -> 'consent_texts') = 'object' then
    for c in select key, value from jsonb_each(payload -> 'consent_texts') loop
      if c.key ~ '^[a-z0-9_]{1,40}$'
         and jsonb_typeof(c.value) = 'string'
         and (payload -> 'consents') ? c.key then
        -- Sin caracteres de control y como mucho 2000 caracteres.
        txt := left(regexp_replace(c.value #>> '{}', '[[:cntrl:]]+', ' ', 'g'), 2000);
        update public.consents
           set consent_text = btrim(txt)
         where item_id = new_id and purpose = c.key and consent_text is null;
      end if;
    end loop;
  end if;

  return new_id;
end;
$$;

revoke all on function public.submit_item(jsonb) from public;
grant execute on function public.submit_item(jsonb) to anon, authenticated;
