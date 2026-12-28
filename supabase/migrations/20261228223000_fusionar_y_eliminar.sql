-- =====================================================================
-- Panel: fusionar dos fichas y eliminar las ocultas
-- =====================================================================
-- Fusionar: la que desaparece es siempre una ficha de oficio sin respuesta.
-- Una inscrita o aceptada se queda siempre, con sus permisos y su acceso.
-- Eliminar: solo fichas ocultas, archivadas o rechazadas. Una visible se
-- oculta antes. Las de oficio y las que borra la propia entidad siguen igual.
-- =====================================================================

-- El ID y el enlace de la ficha que se unió llevan a la que queda.
create table public.merged_items (
  old_id    text primary key,
  item_id   text not null references public.items (id) on delete cascade on update cascade,
  token     uuid unique,          -- null si la que queda es de la entidad
  name_keys text[] not null,      -- para que el Excel no la vuelva a crear
  area      text,
  merged_at timestamptz not null default now(),
  merged_by uuid references auth.users (id) on delete set null
);
create index merged_items_item_idx on public.merged_items (item_id);
alter table public.merged_items enable row level security;
revoke all on public.merged_items from anon, authenticated;
grant all on public.merged_items to service_role;

-- Para los enlaces antiguos del mapa. Solo dice fichas que ya son públicas.
create or replace function public.merged_into(p_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.item_id from public.merged_items m
  where m.old_id = upper(btrim(p_id))
    and exists (select 1 from public.public_items p where p.id = m.item_id);
$$;

create or replace function public.team_item_by_token(p_token uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
  from (select item_id from public.team_item_links where token = p_token
        union all
        select item_id from public.merged_items where token = p_token) k
  join public.items i on i.id = k.item_id
  where i.verification_status = 'pending';
$$;

create or replace function public.request_team_item_link(p_item text)
returns table (email text, token uuid, name text)
language sql
volatile
security definer
set search_path = ''
as $$
  update public.team_item_links k
     set requests = k.requests + 1, requested_at = now()
    from public.items i
   where i.id = coalesce((select m.item_id from public.merged_items m where m.old_id = p_item), p_item)
     and k.item_id = i.id
     and i.team_state in ('unclaimed', 'declined')
     and i.verification_status = 'pending'
     and i.contributor_email is not null
     and k.requests < 3
     and (k.requested_at is null or k.requested_at < now() - interval '1 day')
  returning i.contributor_email, k.token, i.name;
$$;


-- ---------------------------------------------------------------------
-- Fusionar
-- ---------------------------------------------------------------------
-- p_take: { campo: 'drop' | 'both' } · lo que no está se queda como en p_keep.
--   campos: name, location, contributor_email, source_reference, data.<clave>
--   both: junta las dos listas (varias opciones o etiquetas).
-- p_img: imagen de la otra ficha, ya copiada a la carpeta de p_keep.

create or replace function public.merge_items(p_keep text, p_drop text, p_take jsonb default '{}', p_img text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  k    public.items%rowtype;
  d    public.items%rowtype;
  l    public.team_item_links%rowtype;
  t    public.item_types%rowtype;
  merged jsonb;
  c    record;
  a    jsonb;
  b    jsonb;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede fusionar fichas' using errcode = '42501';
  end if;
  if p_keep = p_drop then raise exception 'Son la misma ficha'; end if;
  perform 1 from public.items where id in (p_keep, p_drop) order by id for update;
  select * into k from public.items where id = p_keep;
  select * into d from public.items where id = p_drop;
  if k.id is null or d.id is null then raise exception 'Una de las dos fichas ya no está'; end if;
  if d.team_state is distinct from 'unclaimed' then
    raise exception 'La ficha de «%» es de la entidad: tiene que ser la que se queda', d.name;
  end if;
  if k.type <> d.type then raise exception 'Las dos fichas son de tipos distintos'; end if;
  if k.team_state is distinct from 'unclaimed' and p_take ?| array['contributor_email', 'source_reference'] then
    raise exception 'El acceso de una ficha que es de la entidad no se cambia al fusionar';
  end if;
  if p_img is not null and p_img not like p_keep || '/%' and not (p_img ~* '^https://' and p_img = d.img) then
    raise exception 'La imagen no es de estas fichas';
  end if;
  select * into strict t from public.item_types where slug = k.type;

  merged := k.data;
  for c in select substr(e.key, 6) as key, e.value #>> '{}' as mode from jsonb_each(coalesce(p_take, '{}')) e where e.key like 'data.%' loop
    a := k.data -> c.key;
    b := d.data -> c.key;
    if b is null or not exists (select 1 from jsonb_array_elements(t.fields) f where f ->> 'key' = c.key) then continue; end if;
    if c.mode = 'both' and jsonb_typeof(a) = 'array' and jsonb_typeof(b) = 'array' then
      b := a || coalesce((select jsonb_agg(x) from jsonb_array_elements(b) x where not a @> jsonb_build_array(x)), '[]');
    elsif c.mode = 'both' and jsonb_typeof(a) = 'string' and jsonb_typeof(b) = 'string' then
      -- Etiquetas: texto separado por comas, sin repetir las que solo cambian en tildes o mayúsculas.
      select to_jsonb(string_agg(x.tag, ', ' order by x.n)) into b from (
        select distinct on (public.normalize_key(btrim(s.tag))) btrim(s.tag) as tag, s.n
        from regexp_split_to_table((a #>> '{}') || ',' || (b #>> '{}'), ',') with ordinality s(tag, n)
        where btrim(s.tag) <> '' order by public.normalize_key(btrim(s.tag)), s.n) x;
    end if;
    merged := merged || jsonb_build_object(c.key, b);
  end loop;

  update public.items i set
    name = case when p_take ? 'name' then d.name else i.name end,
    location_id = case when p_take ? 'location' then d.location_id else i.location_id end,
    location_text = case when p_take ? 'location' then d.location_text else i.location_text end,
    area = case when p_take ? 'location' then d.area else i.area end,
    locality = case when p_take ? 'location' then d.locality else i.locality end,
    lat = case when p_take ? 'location' then d.lat else i.lat end,
    lon = case when p_take ? 'location' then d.lon else i.lon end,
    data = merged,
    img = coalesce(p_img, i.img),
    contributor_email = case when p_take ? 'contributor_email' then d.contributor_email else i.contributor_email end,
    source_reference = case when p_take ? 'source_reference' then d.source_reference else i.source_reference end,
    verification_notes = concat_ws(E'\n', nullif(i.verification_notes, ''),
      'Unida con «' || d.name || '» (' || d.id || '). Fuente de aquella: ' || coalesce(d.source_reference, 'no consta'),
      nullif(d.verification_notes, ''))
  where i.id = k.id;

  select * into l from public.team_item_links where item_id = d.id;
  -- Un solo correo por entidad: si ya se escribió a una, cuenta para la que queda.
  update public.team_item_links x set
    sent_to = case when x.sent_at is null then l.sent_to else x.sent_to end,
    sent_by = case when x.sent_at is null then l.sent_by else x.sent_by end,
    sent_at = coalesce(x.sent_at, l.sent_at),
    requests = greatest(x.requests, l.requests),
    requested_at = greatest(x.requested_at, l.requested_at)
  where x.item_id = k.id and l.item_id is not null;

  -- Si la que queda es de la entidad, el enlace de la otra no da acceso a ella.
  update public.merged_items set
    item_id = k.id,
    token = case when k.team_state = 'unclaimed' then token end
  where item_id = d.id;
  insert into public.merged_items (old_id, item_id, token, name_keys, area, merged_by)
  values (d.id, k.id, case when k.team_state = 'unclaimed' then l.token end,
          public.item_keys(d.name, null, '{}') || public.item_keys(k.name, null, '{}'), d.area, auth.uid());
  delete from public.items where id = d.id;
end;
$$;


-- ---------------------------------------------------------------------
-- Eliminar
-- ---------------------------------------------------------------------

-- Huellas de una ficha y de las que se unieron a ella: no vuelven por el Excel.
create or replace function public.block_item(p_item public.items)
returns void
language sql
volatile
set search_path = ''
as $$
  insert into public.import_blocks (hash)
  select unnest(public.hash_keys(public.item_keys(p_item.name, p_item.contributor_email, p_item.data)
    || coalesce((select array_agg(n) from public.merged_items m, unnest(m.name_keys) n where m.item_id = p_item.id), '{}')))
  on conflict do nothing;
$$;

create or replace function public.delete_team_item(p_item text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it public.items%rowtype;
begin
  select * into it from public.items where id = p_item and team_state is not null for update;
  if not found then return false; end if;
  perform public.block_item(it);
  delete from public.items where id = it.id;
  return true;
end;
$$;

-- Con la ficha se van sus permisos, cambios, vídeos y bienvenidas.
-- → { deleted: [{ id, name, images: [ruta] }], kept: [{ id, name }] }
--   kept: las que entretanto han dejado de estar ocultas.
create or replace function public.delete_hidden_items(p_ids text[], p_block boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it      public.items%rowtype;
  deleted jsonb := '[]';
  kept    jsonb := '[]';
  images  jsonb;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede eliminar fichas' using errcode = '42501';
  end if;
  for it in select * from public.items where id = any (p_ids) order by id for update loop
    if it.status = 'active' and it.verification_status <> 'rejected' then
      kept := kept || jsonb_build_object('id', it.id, 'name', it.name);
      continue;
    end if;
    select coalesce(jsonb_agg(x), '[]') into images from (
      select it.img as x where it.img is not null
      union
      select c.changes -> 'img' ->> 'to' from public.item_changes c
      where c.item_id = it.id and c.changes -> 'img' ->> 'to' is not null) s;
    if p_block then perform public.block_item(it); end if;
    delete from public.items where id = it.id;
    deleted := deleted || jsonb_build_object('id', it.id, 'name', it.name, 'images', images);
  end loop;
  return jsonb_build_object('deleted', deleted, 'kept', kept);
end;
$$;

-- Nadie borra una ficha saltándose estas reglas, tampoco con sesión del equipo.
revoke delete, truncate on public.items from anon, authenticated;

revoke all on function public.merged_into(text), public.merge_items(text, text, jsonb, text),
  public.block_item(public.items), public.delete_hidden_items(text[], boolean) from public, anon, authenticated;
grant execute on function public.merged_into(text) to anon, authenticated;
grant execute on function public.merge_items(text, text, jsonb, text), public.delete_hidden_items(text[], boolean) to authenticated;


-- ---------------------------------------------------------------------
-- El Excel reconoce las fichas que se unieron
-- ---------------------------------------------------------------------
-- Lo mismo que antes, con un valor nuevo en match:
--   merged  se unió a otra ficha (target): no se vuelve a crear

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
  merged  public.items%rowtype;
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

          -- Se unió a otra ficha: su fila del Excel no la vuelve a crear.
          merged := null;
          if wanted is null then
            select i.* into merged from public.merged_items m join public.items i on i.id = m.item_id
            where m.name_keys && public.item_keys(r ->> 'name', null, '{}') and m.area is not distinct from loc.area
              and not (public.item_keys(i.name, null, '{}') && public.item_keys(r ->> 'name', null, '{}'))
            limit 1;
            if merged.id is not null and not (coalesce(public.item_keys(twin.name, null, '{}'), '{}') && public.item_keys(r ->> 'name', null, '{}')
                                              and twin.area is not distinct from loc.area) then
              results := results || jsonb_build_object(
                'id', new_id, 'result', 'duplicate', 'detail', merged.name || ', ' || merged.id,
                'target', merged.id, 'changes', '[]'::jsonb, 'match', 'merged');
              continue;
            end if;
          end if;

          if twin.id is not null then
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
