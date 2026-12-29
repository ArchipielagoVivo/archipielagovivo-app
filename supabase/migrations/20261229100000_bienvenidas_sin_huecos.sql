-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Bienvenidas sin huecos
--
-- Si falta un dato (municipio privado, sin isla…), la plantilla dejaba
-- espacios y paréntesis sueltos: «desde  (Tenerife)». Ahora:
--   · «desde  (Tenerife)» → «desde Tenerife»; «()» desaparece; sin espacios
--     dobles ni antes de un signo de puntuación.
--   · Claves nuevas para la plantilla: {locality} o {town} (municipio) e
--     {island} o {area} (isla), con la misma privacidad que {place}.
-- Las bienvenidas sin publicar se rehacen, salvo las retocadas a mano
-- (las que no coinciden con lo que generaba la versión anterior).
-- =====================================================================

create temporary table welcome_before on commit drop as
select a.id, public.build_welcome_text(i) as body
  from public.announcements a
  join public.items i on i.id = a.item_id
 where a.channel in ('social', 'whatsapp') and a.status in ('draft', 'approved')
   and a.published_at is null;

create or replace function public.build_welcome_text_with(e public.items, tpl text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  s     public.settings%rowtype;
  place text;
  town  text;
  gap   constant text := chr(1);  -- lugar vacío, para quitar «desde»
  isle  text;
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

  select case when prec in ('region', 'area') then null else nullif(coalesce(e.locality, l.locality), '') end,
         case when prec = 'region' then null else nullif(coalesce(e.area, l.area), '') end
    into town, isle
    from (select 1) x
    left join public.locations l on l.id = e.location_id;
  -- Municipio igual que la isla (p. ej. una isla sin municipios): una vez.
  if town = isle then town := null; end if;
  place := nullif(concat_ws(', ', town, isle), '');

  url := case
    when s.public_map_url is null then ''
    else rtrim(s.public_map_url, '/') || '/?item=' || e.id
  end;

  txt := coalesce(tpl, '');
  txt := replace(txt, '{name}', coalesce(e.name, ''));
  txt := replace(txt, '{place_suffix}', case when place is null then gap else ' (' || place || ')' end);
  txt := replace(txt, '{place}', coalesce(place, gap));
  txt := replace(txt, '{locality}', coalesce(town, gap));
  txt := replace(txt, '{town}', coalesce(town, gap));
  txt := replace(txt, '{island}', coalesce(isle, gap));
  txt := replace(txt, '{area}', coalesce(isle, gap));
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

  -- Lugar vacío: fuera también la preposición que lo introduce
  -- («desde {place}» sin lugar → nada).
  -- «de {locality} ({island})» sin municipio → «de Tenerife».
  txt := regexp_replace(txt, gap || '[ \t]*\(([^()\n]+)\)', '\1', 'g');
  txt := regexp_replace(txt, '(\m(desde|de|del|en)[ \t]+)?' || gap, '', 'gi');
  -- Huecos vacíos: «desde  (Tenerife)» (falta el municipio) → «desde Tenerife»;
  -- «()» → nada; espacios dobles y antes de puntuación, fuera.
  txt := regexp_replace(txt, '[ \t]{2,}\(([^()\n]+)\)', ' \1', 'g');
  txt := regexp_replace(txt, '\([ \t]*\)|¿[ \t]*\?|¡[ \t]*!', '', 'g');
  txt := regexp_replace(txt, '[ \t]{2,}', ' ', 'g');
  txt := regexp_replace(txt, '[ \t]+([.,;:!?)])', '\1', 'g');
  txt := regexp_replace(txt, '(\(|¿|¡)[ \t]+', '\1', 'g');
  txt := regexp_replace(txt, '[ \t]+\n', E'\n', 'g');
  txt := regexp_replace(txt, '\n[ \t]+', E'\n', 'g');
  -- Limpia líneas vacías repetidas si falta algún dato.
  txt := regexp_replace(txt, E'\\n{3,}', E'\n\n', 'g');
  return btrim(txt);
end;
$$;

update public.announcements a
   set body = public.build_welcome_text(i)
  from public.items i, welcome_before w
 where w.id = a.id and i.id = a.item_id
   and btrim(coalesce(a.body, '')) = w.body;
