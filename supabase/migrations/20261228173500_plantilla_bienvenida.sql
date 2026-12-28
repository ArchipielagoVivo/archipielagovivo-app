-- Al cambiar la plantilla de bienvenida en Ajustes, las bienvenidas «Por
-- revisar» toman la nueva. Solo las que siguen con el texto generado por la
-- plantilla anterior: si alguien retocó el texto a mano, no se toca. Las ya
-- aprobadas o publicadas tampoco.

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

create or replace function public.build_welcome_text(e public.items)
returns text
language sql
stable
set search_path = ''
as $$
  select public.build_welcome_text_with(e, (select social_welcome_template from public.settings));
$$;

revoke all on function public.build_welcome_text_with(public.items, text) from public, anon;

create or replace function public.rewrite_drafts_on_template_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.social_welcome_template is distinct from old.social_welcome_template then
    update public.announcements a
       set body = public.build_welcome_text_with(i, new.social_welcome_template)
      from public.items i
     where a.item_id = i.id
       and a.channel in ('social', 'whatsapp')
       and a.status = 'draft'
       and btrim(coalesce(a.body, '')) = public.build_welcome_text_with(i, old.social_welcome_template);
  end if;
  return new;
end;
$$;

revoke all on function public.rewrite_drafts_on_template_change() from public;

drop trigger if exists settings_rewrite_welcome_drafts on public.settings;
create trigger settings_rewrite_welcome_drafts
  after update of social_welcome_template on public.settings
  for each row execute function public.rewrite_drafts_on_template_change();

-- Puesta al día: las que se crearon con la plantilla inicial y siguen sin
-- retocar pasan a la plantilla actual.
update public.announcements a
   set body = public.build_welcome_text(i)
  from public.items i
 where a.item_id = i.id
   and a.channel in ('social', 'whatsapp')
   and a.status = 'draft'
   and btrim(coalesce(a.body, '')) = public.build_welcome_text_with(i,
         E'🌱 Damos la bienvenida a {name} a Archipiélago Vivo{place_suffix}.\n\n{mission}\n\nConoce su ficha en el mapa: {map_url}');

-- Botón «Rehacer con la plantilla» del panel: vuelve a escribir el texto de
-- una bienvenida con la plantilla actual (pisa lo retocado a mano).
create or replace function public.rebuild_welcome(announcement_id bigint)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  txt text;
begin
  if not public.is_staff() then
    raise exception 'Solo el equipo puede rehacer bienvenidas' using errcode = '42501';
  end if;
  update public.announcements a
     set body = public.build_welcome_text(i)
    from public.items i
   where a.id = announcement_id and a.item_id = i.id
     and a.channel in ('social', 'whatsapp') and a.status in ('draft', 'approved')
  returning a.body into txt;
  return txt;
end;
$$;

revoke all on function public.rebuild_welcome(bigint) from public, anon;
grant execute on function public.rebuild_welcome(bigint) to authenticated;
