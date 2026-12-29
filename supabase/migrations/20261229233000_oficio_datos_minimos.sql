-- =====================================================================
-- Fichas de oficio: solo los datos mínimos hasta que la entidad responda
-- =====================================================================
-- Sin su permiso no se publica todo lo que sabemos. Mientras una ficha está
-- sin respuesta (team_state = 'unclaimed') solo pueden ser públicos:
--   nombre, tipo, isla, municipio, imagen, categoría, descripción
--   y un enlace: la web o, si no hay o el equipo prefiere otra, una red.
-- El resto se guarda igual, pero es privado: lo ven el equipo y la entidad, que
-- decide qué enseñar al aceptar o completar. Vale para el panel, el Excel y
-- cualquier otra vía, porque lo aplica el trigger de la ficha.
-- =====================================================================

-- El enlace, en orden de preferencia. Sin WhatsApp ni Telegram, que son para
-- contactar.
create or replace function public.team_link_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['url', 'instagram', 'facebook', 'mastodon', 'pixelfed', 'bsky', 'threads', 'tiktok', 'x',
               'youtube', 'linkedin', 'github'];
$$;

-- De lo que se quiere publicar, lo que se puede sin permiso. Con p_any_link, si
-- no hay ningún enlace elegido se toma el primero que tenga la ficha.
create or replace function public.team_public_fields(p_wanted text[], p_data jsonb, p_any_link boolean)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array(select distinct k from unnest(p_wanted) k
                where k in ('img', 'location', 'island', 'category', 'description'))
      || array(select l.k from unnest(public.team_link_keys()) with ordinality l(k, n)
                where nullif(btrim(p_data ->> l.k), '') is not null and (p_any_link or l.k = any (p_wanted))
                order by (l.k = any (p_wanted)) desc, l.n limit 1);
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

  if new.team_state = 'unclaimed' then
    -- El Excel no dice qué se publica y la columna nace vacía: los mínimos.
    if tg_op = 'INSERT' and pub = '{}' then pub := public.item_declared_keys(new.type); end if;
    pub := public.team_public_fields(pub, new.data,
      -- Si cambian los enlaces sin decir cuál se enseña (el Excel), uno cualquiera.
      tg_op = 'UPDATE' and new.public_fields is not distinct from old.public_fields
        and exists (select 1 from unnest(public.team_link_keys()) l where new.data -> l is distinct from old.data -> l));
  end if;

  new.public_fields := array(select distinct k from unnest(pub) k where k = any (keys) order by k);
  new.private_fields := array(select k from unnest(keys) k
                               where not (k = any (new.public_fields)) order by k);
  return new;
end;
$$;

-- El correo que se escribe en la ficha es también el de contacto si no hay otro:
-- si no, seguía constando como «Falta el correo».
create or replace function public.team_item_email()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.team_state = 'unclaimed' and nullif(btrim(new.contributor_email), '') is null
     and btrim(new.data ->> 'email') ~* '^[^[:space:]@<>",;]+@[^[:space:]@<>",;]+\.[a-z]{2,}$'
     and (tg_op = 'INSERT' or new.data ->> 'email' is distinct from old.data ->> 'email') then
    new.contributor_email := lower(btrim(new.data ->> 'email'));
  end if;
  return new;
end;
$$;
create trigger items_team_email before insert or update on public.items
  for each row execute function public.team_item_email();

revoke all on function public.team_item_email() from public, anon, authenticated;


-- Las que ya están. Sin tocar updated_at ni las fechas de la ficha. El aviso
-- dice cuánto deja de verse, sin nombrar ninguna.
do $$
declare
  n_items int;
  n_data  int;
  detail  text;
begin
  with gone as (
    select i.id, k from public.items i, unnest(i.public_fields) k
     where i.team_state = 'unclaimed'
       and not (k = any (public.team_public_fields(i.public_fields, i.data, true)))
       and nullif(btrim(i.data ->> k), '') is not null and i.data ->> k <> '[]')
  select count(distinct id), count(*), (select string_agg(k || ' ' || n, ', ' order by n desc, k)
         from (select k, count(*) as n from gone group by k) x)
    into n_items, n_data, detail from gone;
  raise notice 'Fichas de oficio sin respuesta: %. Dejan de verse % datos en % fichas (%)',
    (select count(*) from public.items where team_state = 'unclaimed'), n_data, n_items, detail;
end;
$$;

alter table public.items disable trigger user;
-- Las que entraron por el Excel con todo sin marcar: también los mínimos.
update public.items set public_fields = public.item_declared_keys(type)
 where team_state = 'unclaimed' and public_fields = '{}';
update public.items set public_fields = array(
  select k from unnest(public.team_public_fields(public_fields, data, true)) k
   where k = any (public.item_privacy_keys(type, data)) order by k)
 where team_state = 'unclaimed';
update public.items set private_fields = array(
  select k from unnest(public.item_privacy_keys(type, data)) k
   where not (k = any (public_fields)) order by k)
 where team_state = 'unclaimed';
update public.items set contributor_email = lower(btrim(data ->> 'email'))
 where team_state = 'unclaimed' and nullif(btrim(contributor_email), '') is null
   and btrim(data ->> 'email') ~* '^[^[:space:]@<>",;]+@[^[:space:]@<>",;]+\.[a-z]{2,}$';
alter table public.items enable trigger user;


-- La vista pública. Solo cambia la precisión del lugar en estas fichas.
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
      -- De oficio sin respuesta: el municipio, nunca el punto exacto.
      when t.public_precision = 'locality' or i.team_state = 'unclaimed' then 'locality'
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
