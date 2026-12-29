-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Devolver una ficha para corregir
--
-- Desde el panel, el equipo devuelve una ficha a quien la inscribió con
-- observaciones (return_item). Le llega un correo con ellas y el enlace a
-- «Mi ficha», donde también las ve. La ficha queda «Pendiente de corregir»
-- (no rechazada): sigue en el mapa igual que antes. Cuando quien la lleva
-- guarda cambios desde «Mi ficha», vuelve a «Por verificar» y se avisa
-- al equipo. Las fichas de oficio sin reclamar no se pueden devolver.
-- =====================================================================

alter table public.items
  add column if not exists returned_at timestamptz,
  add column if not exists return_note text,
  add column if not exists returned_by uuid references auth.users (id) on delete set null;

-- Aviso por la función de correo (mismos secretos que las altas).
create or replace function public.notify_item_return(p_item text, p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  fn_url    text;
  fn_secret text;
begin
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'notify_verifiers_url';
  select decrypted_secret into fn_secret from vault.decrypted_secrets where name = 'notify_verifiers_secret';
  if fn_url is null or fn_secret is null then
    return;
  end if;
  perform net.http_post(
    url     := fn_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-notify-secret', fn_secret),
    body    := (
      select jsonb_build_object('type', 'UPDATE', 'table', 'item_returns', 'record', jsonb_build_object(
        'id', i.id, 'name', i.name, 'event', p_event,
        'contributor_email', i.contributor_email, 'contributor_name', i.contributor_name,
        'review_note', i.return_note))
      from public.items i where i.id = p_item));
exception when others then
  -- Un fallo del aviso nunca debe impedir guardar.
  raise warning 'notify_item_return: %', sqlerrm;
end;
$$;

revoke all on function public.notify_item_return(text, text) from public, anon, authenticated;

-- Devolver con observaciones (equipo).
create or replace function public.return_item(p_item text, p_note text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it   public.items%rowtype;
  note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not public.is_staff() then
    raise exception 'Solo el equipo puede devolver fichas' using errcode = '42501';
  end if;
  if note is null then
    raise exception 'Escribe qué hay que corregir' using errcode = '22023';
  end if;
  if length(note) > 4000 then
    raise exception 'Las observaciones son demasiado largas' using errcode = '22023';
  end if;
  select * into it from public.items where id = p_item for update;
  if not found then
    raise exception 'No existe esa ficha' using errcode = '22023';
  end if;
  if it.team_state = 'unclaimed' or nullif(btrim(coalesce(it.contributor_email, '')), '') is null then
    raise exception 'Esta ficha no tiene a quién devolverla' using errcode = '22023';
  end if;

  update public.items
     set returned_at = now(), return_note = note, returned_by = auth.uid()
   where id = p_item;
  perform public.notify_item_return(p_item, 'returned');
end;
$$;

revoke all on function public.return_item(text, text) from public, anon;
grant execute on function public.return_item(text, text) to authenticated;

-- Quien lleva la ficha guarda cambios desde «Mi ficha»: vuelve a
-- «Por verificar» y se avisa al equipo.
create or replace function public.items_clear_return()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.returned_at is not null
     and new.returned_at is not distinct from old.returned_at
     and public.session_email() = lower(btrim(old.contributor_email))
     and not public.is_staff() then
    new.returned_at := null;
    perform public.notify_item_return(new.id, 'resubmitted');
  end if;
  return new;
end;
$$;

drop trigger if exists items_clear_return on public.items;
create trigger items_clear_return
  before update on public.items
  for each row execute function public.items_clear_return();

-- En fichas ya verificadas los cambios esperan en item_changes: también
-- quitan el «Pendiente de corregir» (el aviso al equipo ya lo da la propuesta).
create or replace function public.item_changes_clear_return()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.items set returned_at = null
   where id = new.item_id and returned_at is not null;
  return new;
end;
$$;

drop trigger if exists item_changes_clear_return on public.item_changes;
create trigger item_changes_clear_return
  after insert on public.item_changes
  for each row execute function public.item_changes_clear_return();

-- «Mi ficha» enseña las observaciones mientras esté pendiente de corregir.
create or replace function public.owner_item(p_item text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', i.id,
    'type', i.type,
    'name', i.name,
    'status', i.status,
    'team_state', i.team_state,
    'verification_status', i.verification_status,
    'location', l.label,
    'img', i.img,
    'data', (
      select coalesce(jsonb_object_agg(f ->> 'key', i.data -> (f ->> 'key')), '{}'::jsonb)
      from public.owner_fields(i.type) f
      where i.data ? (f ->> 'key')
    ),
    'private_fields', to_jsonb(i.private_fields),
    'contributor_name', i.contributor_name,
    'contributor_email', i.contributor_email,
    'consents', (
      select coalesce(jsonb_object_agg(c.purpose, true), '{}'::jsonb)
      from public.consents c
      where c.item_id = i.id and c.status = 'granted' and c.withdrawn_at is null
    ),
    'created_at', i.created_at,
    'updated_at', i.updated_at,
    'pending', (
      select jsonb_build_object('changes', p.changes, 'updated_at', p.updated_at)
      from public.item_changes p
      where p.item_id = i.id and p.status = 'pending'
    ),
    -- El equipo la ha devuelto para corregir: sus observaciones.
    'returned', case when i.returned_at is null then null
      else jsonb_build_object('at', i.returned_at, 'note', i.return_note) end,
    'last_review', (
      select jsonb_build_object('status', r.status, 'note', r.review_note, 'at', r.reviewed_at)
      from public.item_changes r
      where r.item_id = i.id and r.status in ('approved', 'rejected')
      order by r.reviewed_at desc limit 1
    )
  )
  from public.items i
  left join public.locations l on l.id = i.location_id
  where i.id = p_item;
$$;
