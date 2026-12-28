-- =====================================================================
-- Fichas de oficio: volver a subir el Excel actualiza lo que ya existe
-- =====================================================================
-- Una fila que coincide con una ficha ya no solo ofrece duplicarla:
--   · Mismo nombre y misma isla: es la misma. Se propone actualizarla.
--   · Solo comparte nombre, correo, web o red: elige el equipo.
--   · La ficha ya es de la entidad (la aceptó o se inscribió): no se toca.
-- Una celda vacía no borra nada. El ID, el enlace y los envíos se conservan.
-- =====================================================================

-- De qué enlace salió el logo que tiene la ficha, para saber si el Excel trae otro.
alter table public.team_item_links add column logo_url text;

-- Lo que cambiaría en una ficha: [{ field, before, after }].
create or replace function public.team_item_changes(p_item public.items, p_row jsonb, p_data jsonb, p_loc public.locations)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('field', c.field, 'before', c.old, 'after', c.new) order by c.pos), '[]'::jsonb)
  from (
    select 1 as pos, 'name' as field, to_jsonb(p_item.name) as old, to_jsonb(btrim(p_row ->> 'name')) as new
    union all
    -- Sin municipio en el Excel, se queda el que ya tuviera en esa isla.
    select 2, 'location', to_jsonb(coalesce(p_item.location_text, '')), to_jsonb(p_loc.label)
    where p_item.location_id is distinct from p_loc.id
      and not (p_loc.level <> 'locality' and p_item.area is not distinct from p_loc.area)
    union all
    select 3, 'data.' || d.key, p_item.data -> d.key, d.value from jsonb_each(p_data) d
    union all
    select 4, 'contributor_email', to_jsonb(p_item.contributor_email), to_jsonb(lower(btrim(p_row ->> 'contributor_email')))
    union all
    select 5, 'source_reference', to_jsonb(p_item.source_reference), to_jsonb(btrim(p_row ->> 'source_reference'))
    union all
    select 6, 'verification_notes', null, to_jsonb(btrim(p_row ->> 'verification_notes'))
    where strpos(coalesce(p_item.verification_notes, ''), btrim(p_row ->> 'verification_notes')) = 0
    union all
    -- Una imagen que subió el equipo a mano no se cambia desde el Excel.
    select 7, 'logo', to_jsonb(l.logo_url), to_jsonb(btrim(p_row ->> 'logo'))
    from public.team_item_links l
    where l.item_id = p_item.id
      and (p_item.img is null or (l.logo_url is not null and p_item.img = p_item.id || '/logo.webp'))
  ) c
  where c.new is not null and c.new not in ('""'::jsonb, '[]'::jsonb, 'null'::jsonb)
    and c.new is distinct from c.old;
$$;

-- p_items: [{ id, name, location, data, contributor_email, source_reference,
--              verification_notes, logo, allow_duplicate, update, fields }]
--   update: ID de la ficha que se actualiza · fields: qué cambios se aceptan
-- → { items: [{ id, result, detail, … }] }
--   result: imported · updated · duplicate · blocked · error
--   duplicate trae además:
--     target   ID de la ficha que coincide
--     match    same (es la misma) · similar (elige el equipo) ·
--              theirs (es de la entidad) · repeated (otra fila de este archivo)
--     changes  con same y similar, lo que cambiaría (vacío si esa ficha ya es otra fila)
-- Sin update ni allow_duplicate, una coincidencia nunca escribe nada.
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
  twin    public.items%rowtype;
  same    boolean;
  wanted  text;
  changes jsonb;
  mine    text[] := '{}';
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
      wanted := nullif(r ->> 'update', '');
      begin
        if coalesce(btrim(r ->> 'source_reference'), '') !~* '^https?://' then
          raise exception 'Falta el enlace de donde salió la información';
        end if;

        -- Lo que necesita u ofrece solo puede decirlo la entidad.
        select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) into clean
        from jsonb_each(r -> 'data') d
        where d.key not in ('needs', 'offers')
          and exists (select 1 from jsonb_array_elements(t.fields) f where f ->> 'key' = d.key);

        select * into loc from public.locations
        where label_key = public.normalize_key(r ->> 'location');
        if not found then
          raise exception 'No existe la ubicación «%»', r ->> 'location';
        end if;

        keys := public.item_keys(r ->> 'name', r ->> 'contributor_email', clean);

        if not coalesce((r ->> 'allow_duplicate')::boolean, false) then
          -- La más parecida primero; si hay dos iguales, manda la de la entidad.
          select i.* into twin from public.items i
          where public.item_keys(i.name, i.contributor_email, i.data) && keys
            and (wanted is null or i.id = wanted)
          order by (public.item_keys(i.name, null, '{}') && public.item_keys(r ->> 'name', null, '{}')
                    and i.area is not distinct from loc.area) desc,
                   (i.team_state is distinct from 'unclaimed') desc, i.created_at, i.id
          limit 1;

          if found then
            same := public.item_keys(twin.name, null, '{}') && public.item_keys(r ->> 'name', null, '{}')
                    and twin.area is not distinct from loc.area;
            changes := case when twin.team_state = 'unclaimed' and not twin.id = any (mine)
              then public.team_item_changes(twin, r, clean, loc) else '[]'::jsonb end;

            if wanted is null then
              results := results || jsonb_build_object(
                'id', new_id, 'result', 'duplicate', 'detail', twin.name || ', ' || twin.id,
                'target', twin.id, 'changes', changes,
                'match', case when same and twin.id = any (mine) then 'repeated'
                              when twin.team_state is distinct from 'unclaimed' then 'theirs'
                              when same then 'same' else 'similar' end);
              if same then mine := mine || twin.id; end if;
              continue;
            end if;

            select i.* into twin from public.items i where i.id = wanted for update;
            if twin.team_state is distinct from 'unclaimed' then
              raise exception 'La entidad ya respondió: su ficha no se cambia desde el Excel';
            end if;
            if twin.id = any (mine) then
              raise exception 'Otra fila de este archivo ya actualiza esa ficha';
            end if;
            -- Se calcula otra vez: la ficha pudo cambiar desde el ensayo.
            select coalesce(jsonb_object_agg(c ->> 'field', c -> 'after'), '{}'::jsonb) into changes
            from jsonb_array_elements(public.team_item_changes(twin, r, clean, loc)) c
            where r -> 'fields' ? (c ->> 'field');

            update public.items i set
              name = coalesce(changes ->> 'name', i.name),
              location_id = case when changes ? 'location' then loc.id else i.location_id end,
              location_text = case when changes ? 'location' then loc.label else i.location_text end,
              area = case when changes ? 'location' then loc.area else i.area end,
              locality = case when changes ? 'location' then loc.locality else i.locality end,
              -- El punto marcado a mano era del lugar anterior.
              lat = case when changes ? 'location' then null else i.lat end,
              lon = case when changes ? 'location' then null else i.lon end,
              data = i.data || (select coalesce(jsonb_object_agg(substr(c.key, 6), c.value), '{}'::jsonb)
                                from jsonb_each(changes) c where c.key like 'data.%'),
              contributor_email = coalesce(changes ->> 'contributor_email', i.contributor_email),
              source_reference = coalesce(changes ->> 'source_reference', i.source_reference),
              verification_notes = case when changes ? 'verification_notes'
                then concat_ws(E'\n', nullif(i.verification_notes, ''), changes ->> 'verification_notes')
                else i.verification_notes end
            where i.id = twin.id;
            mine := mine || twin.id;
            results := results || jsonb_build_object('id', new_id, 'result', 'updated', 'target', twin.id);
            continue;
          elsif wanted is not null then
            raise exception 'La ficha que se iba a actualizar ya no está o ya no coincide';
          end if;
        end if;

        if exists (select 1 from public.import_blocks where hash = any (public.hash_keys(keys))) then
          results := results || jsonb_build_object('id', new_id, 'result', 'blocked');
          continue;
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
        mine := mine || new_id;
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

-- Apunta el logo que se trajo (p_img) o, sin p_img, que no se pudo traer.
create or replace function public.set_team_logo(p_item text, p_url text, p_img text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede cambiar el logo' using errcode = '42501';
  end if;
  update public.items i set
    img = coalesce(p_img, i.img),
    verification_notes = nullif(concat_ws(E'\n',
      nullif(btrim(regexp_replace(coalesce(i.verification_notes, ''), '(^|\n)Falta el logo\. Enlace: [^\n]*', '', 'g'), E'\n'), ''),
      case when p_img is null then 'Falta el logo. Enlace: ' || p_url end), '')
  where i.id = p_item and i.team_state = 'unclaimed';
  if not found then raise exception 'La entidad ya respondió: su ficha no se cambia desde el Excel'; end if;
  if p_img is not null then
    update public.team_item_links set logo_url = p_url where item_id = p_item;
  end if;
end;
$$;

revoke all on function public.team_item_changes(public.items, jsonb, jsonb, public.locations),
  public.set_team_logo(text, text, text) from public, anon, authenticated;
grant execute on function public.set_team_logo(text, text, text) to authenticated;
