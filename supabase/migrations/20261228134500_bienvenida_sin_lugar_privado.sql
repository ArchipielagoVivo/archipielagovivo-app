-- La bienvenida en redes y WhatsApp nombraba la isla aunque la ubicación
-- de la ficha fuese privada. Ahora el lugar sigue la misma regla que el
-- mapa público (public_items): ubicación privada o tipo «solo territorio»,
-- sin lugar; tipo «zona», solo la zona; si no, municipio y zona.

create or replace function public.build_welcome_text(e public.items)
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
           when 'location' = any (e.private_fields) or t.public_precision = 'region' then 'region'
           when t.public_precision = 'area' then 'area'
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

  txt := s.social_welcome_template;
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


-- Rehace los textos aún sin publicar de las fichas afectadas.
update public.announcements a
   set body = public.build_welcome_text(i)
  from public.items i
  join public.item_types t on t.slug = i.type
 where a.item_id = i.id
   and a.channel in ('social', 'whatsapp')
   and a.status in ('draft', 'approved')
   and ('location' = any (i.private_fields) or t.public_precision in ('region', 'area'));
