-- =====================================================================
-- ARCHIPIÉLAGO VIVO · TRAER LAS FICHAS DE LA HOJA DE GOOGLE
--
-- La pestaña Ajustes del panel lee la hoja (.xlsx) en el navegador, la
-- convierte (admin/import-map.js) y llama a import_items:
--
--   · Solo administración.
--   · p_dry_run = true hace lo mismo y lo deshace todo: sirve de ensayo.
--   · Una ficha que ya existe no se toca. Una que se importó y después se
--     borró no vuelve a entrar (imported_items).
--   · Conserva ID, fechas, privados y permisos tal como llegan.
--   · No avisa a nadie: son fichas que ya estaban en el mapa anterior.
-- =====================================================================

create table public.imported_items (
  item_id     text primary key,
  imported_at timestamptz not null default now(),
  imported_by uuid references auth.users (id) on delete set null
);
comment on table public.imported_items is
  'Fichas que ya se trajeron de la hoja. Sin clave foránea a propósito: la marca sigue aunque se borre la ficha.';

alter table public.imported_items enable row level security;
revoke all on public.imported_items from anon, authenticated;
grant all on public.imported_items to service_role;

-- Una ficha importada sin verificar no es una inscripción nueva: ni avisa
-- al equipo ni escribe a la persona. El formulario siempre guarda 'form'.
drop trigger if exists items_notify_verifiers on public.items;
create trigger items_notify_verifiers
  after insert on public.items
  for each row when (new.source is distinct from 'import')
  execute function public.notify_verifiers_on_insert();


-- p_items: [{ id, type, name, location, img, data, private_fields, status,
--   verification_status, verified_at, verification_notes, source_reference,
--   contributor_name, contributor_email, created_at, updated_at,
--   allow_duplicate,
--   consents: [{ purpose, status, consent_version, consent_text, source,
--                source_reference, recorded_by, notes, granted_at, withdrawn_at }] }]
-- p_locations: [{ label, area, locality, layer, level, lat, lon }]
-- → { locations: n, items: [{ id, result, detail }] }
--   result: imported · exists · deleted · duplicate · error

create or replace function public.import_items(
  p_items jsonb, p_locations jsonb default '[]'::jsonb, p_dry_run boolean default true)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r        jsonb;
  results  jsonb := '[]'::jsonb;
  new_locs int := 0;
  new_id   text;
  loc      public.locations%rowtype;
  t        public.item_types%rowtype;
  clean    jsonb;
  twin     text;
  created  timestamptz;
  revised  timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede importar fichas' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 2000 then
    raise exception 'La lista de fichas no es válida' using errcode = '22023';
  end if;

  begin
    insert into public.locations (label, area, locality, layer, level, lat, lon)
    select l.label, l.area, l.locality, l.layer, l.level, l.lat, l.lon
    from jsonb_to_recordset(coalesce(p_locations, '[]'::jsonb))
      as l(label text, area text, locality text, layer text, level text,
           lat double precision, lon double precision)
    where l.level in ('locality', 'area')
    on conflict (label_key) do nothing;
    get diagnostics new_locs = row_count;

    for r in select * from jsonb_array_elements(p_items) loop
      new_id := upper(btrim(r ->> 'id'));

      if exists (select 1 from public.items where id = new_id) then
        results := results || jsonb_build_object('id', new_id, 'result', 'exists');
        continue;
      end if;
      if exists (select 1 from public.imported_items where item_id = new_id) then
        results := results || jsonb_build_object('id', new_id, 'result', 'deleted');
        continue;
      end if;
      if not coalesce((r ->> 'allow_duplicate')::boolean, false) then
        select id into twin from public.items
        where public.normalize_key(btrim(name)) = public.normalize_key(btrim(r ->> 'name'))
        limit 1;
        if found then
          results := results || jsonb_build_object('id', new_id, 'result', 'duplicate', 'detail', twin);
          continue;
        end if;
      end if;

      begin
        select * into t from public.item_types where slug = r ->> 'type';
        if not found then
          raise exception 'No existe el tipo «%»', r ->> 'type';
        end if;
        select * into loc from public.locations
        where label_key = public.normalize_key(r ->> 'location');
        if not found then
          raise exception 'No existe la ubicación «%»', r ->> 'location';
        end if;

        select coalesce(jsonb_object_agg(d.key, d.value), '{}'::jsonb) into clean
        from jsonb_each(r -> 'data') d
        where exists (select 1 from jsonb_array_elements(t.fields) f where f ->> 'key' = d.key);

        created := coalesce((r ->> 'created_at')::timestamptz, now());
        revised := greatest(coalesce((r ->> 'updated_at')::timestamptz, created), created);

        insert into public.items (
          id, type, name, location_id, location_text, area, locality, img, data,
          private_fields, status, verification_status, verified_at, verification_notes,
          source, source_reference, contributor_name, contributor_email,
          created_at, updated_at, content_updated_at
        ) values (
          new_id, t.slug, btrim(r ->> 'name'), loc.id, loc.label, loc.area, loc.locality,
          r ->> 'img', clean,
          array(select jsonb_array_elements_text(coalesce(r -> 'private_fields', '[]'::jsonb))),
          r ->> 'status', r ->> 'verification_status',
          case when r ->> 'verification_status' = 'verified'
               then coalesce((r ->> 'verified_at')::timestamptz, revised) end,
          r ->> 'verification_notes',
          'import', r ->> 'source_reference', r ->> 'contributor_name', r ->> 'contributor_email',
          created, revised, revised
        );

        insert into public.consents (
          item_id, purpose, status, consent_version, consent_text, source,
          source_reference, recorded_by, notes, granted_at, withdrawn_at)
        select new_id, c.purpose, c.status, c.consent_version, c.consent_text,
               coalesce(c.source, 'import'), c.source_reference, c.recorded_by, c.notes,
               coalesce(c.granted_at, created), c.withdrawn_at
        from jsonb_to_recordset(coalesce(r -> 'consents', '[]'::jsonb))
          as c(purpose text, status text, consent_version text, consent_text text, source text,
               source_reference text, recorded_by text, notes text,
               granted_at timestamptz, withdrawn_at timestamptz);

        insert into public.imported_items (item_id, imported_by) values (new_id, auth.uid());
        results := results || jsonb_build_object('id', new_id, 'result', 'imported');
      exception when others then
        -- Solo se pierde esta ficha; las demás siguen.
        results := results || jsonb_build_object('id', new_id, 'result', 'error', 'detail', sqlerrm);
      end;
    end loop;

    if p_dry_run then
      raise exception 'ensayo' using errcode = 'AV001';
    end if;
  exception when sqlstate 'AV001' then
    null; -- el ensayo se deshace; el resultado se conserva
  end;

  return jsonb_build_object('locations', new_locs, 'items', results);
end;
$$;

revoke all on function public.import_items(jsonb, jsonb, boolean) from public, anon;
grant execute on function public.import_items(jsonb, jsonb, boolean) to authenticated;
