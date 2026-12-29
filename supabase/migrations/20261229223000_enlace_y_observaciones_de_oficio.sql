-- =====================================================================
-- Fichas de oficio: enlace para copiar y observaciones a la entidad
-- =====================================================================
-- Muchas no tienen correo ni teléfono, pero sí Instagram u otra red. La
-- administración copia un enlace a la ficha y se lo manda por ahí:
--   · Vale 15 días y se puede anular. Sirve también si la ficha está oculta.
--   · Es otro distinto del que va en el correo, que no caduca.
--   · Deja de servir en cuanto la entidad responde: después entra en «Mi
--     ficha» con el correo que haya dejado.
--   · Con él no se borra nada: se pide, se oculta y decide el equipo.
-- También se pueden devolver con observaciones (return_team_item). Si hay
-- correo de contacto, se le escriben; si no, van en el mensaje para copiar.
-- =====================================================================

create table public.team_item_shares (
  token      uuid primary key default gen_random_uuid(),
  item_id    text not null references public.items (id) on delete cascade on update cascade,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null
);
create index team_item_shares_item_idx on public.team_item_shares (item_id);
alter table public.team_item_shares enable row level security;
revoke all on public.team_item_shares from anon, authenticated;
grant all on public.team_item_shares to service_role;
grant select (item_id, expires_at) on public.team_item_shares to authenticated;
create policy team_item_shares_admin on public.team_item_shares
  for select to authenticated using (public.is_admin());

-- Última vez que se escribieron observaciones a la entidad.
alter table public.team_item_links add column notes_sent_at timestamptz;
grant select (notes_sent_at) on public.team_item_links to authenticated;

-- El correo tipo decía que no se escribiría más. Solo se cambia esa frase, y
-- solo si sigue como estaba.
update public.settings set team_mail_body = replace(team_mail_body,
  'No les escribiremos más sobre esto, salvo que pidan de nuevo su enlace.',
  'Solo les volveremos a escribir sobre esto si hay algo que corregir en la ficha o si piden de nuevo su enlace.')
where id;


-- ---------------------------------------------------------------------
-- Crear y anular el enlace
-- ---------------------------------------------------------------------

-- Devuelve el que ya haya, para no dejar sin efecto uno ya mandado. Con
-- p_renew, el mismo enlace vuelve a valer 15 días. Vale el último día entero,
-- en hora canaria.
create or replace function public.share_team_item(p_item text, p_renew boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  s     public.team_item_shares%rowtype;
  until timestamptz := ((now() at time zone 'Atlantic/Canary')::date + 16)::timestamp at time zone 'Atlantic/Canary';
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede copiar este enlace' using errcode = '42501';
  end if;
  perform 1 from public.items
   where id = p_item and team_state = 'unclaimed' and verification_status = 'pending' for update;
  if not found then
    raise exception 'La entidad ya respondió o la ficha está rechazada: no necesita este enlace' using errcode = '22023';
  end if;
  delete from public.team_item_shares where expires_at <= now();
  select * into s from public.team_item_shares where item_id = p_item order by expires_at desc limit 1;
  if not found then
    insert into public.team_item_shares (item_id, created_by, expires_at)
    values (p_item, auth.uid(), until) returning * into s;
  elsif p_renew then
    update public.team_item_shares set expires_at = until where token = s.token returning * into s;
  end if;
  return jsonb_build_object('token', s.token, 'expires_at', s.expires_at);
end;
$$;

create or replace function public.revoke_team_item_share(p_item text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede anular este enlace' using errcode = '42501';
  end if;
  delete from public.team_item_shares where item_id = p_item;
end;
$$;

-- La ficha que abre un enlace copiado, mientras valga. Aparte de
-- team_item_by_token, que además permite borrar.
create or replace function public.team_item_by_share(p_token uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select i.id from public.team_item_shares s join public.items i on i.id = s.item_id
  where s.token = p_token and s.expires_at > now()
    and i.team_state = 'unclaimed' and i.verification_status = 'pending';
$$;

-- Al fusionar, las peticiones pasan a la que queda. Los enlaces copiados
-- también, salvo que la que queda ya sea de la entidad.
create or replace function public.move_claims_on_merge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.team_item_claims set item_id = new.item_id where item_id = new.old_id;
  update public.team_item_shares set item_id = new.item_id
   where item_id = new.old_id
     and exists (select 1 from public.items i where i.id = new.item_id and i.team_state = 'unclaimed');
  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- Lo que hace la entidad con su enlace
-- ---------------------------------------------------------------------
--   on_map  si ahora se ve en el mapa
--   share   hasta cuándo vale, si es un enlace copiado. En ese caso no se
--           enseña el correo de contacto que tenga la ficha.
create or replace function public.team_item(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.owner_item(i.id)
    || jsonb_build_object('source_reference', i.source_reference,
         'on_map', exists (select 1 from public.public_items p where p.id = i.id))
    || case when k.share then jsonb_build_object('contributor_email', null, 'contributor_name', null,
         'share', (select s.expires_at from public.team_item_shares s where s.token = p_token)) else '{}'::jsonb end
  from (select public.team_item_by_token(p_token) as id, false as share
        union all select public.team_item_by_share(p_token), true) k
  join public.items i on i.id = k.id;
$$;

create or replace function public.save_team_item(p_token uuid, payload jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it     public.items%rowtype;
  shared text := public.team_item_by_share(p_token);
  addr   text;
  stamp  timestamptz;
  res    jsonb;
begin
  select * into it from public.items
   where id = coalesce(shared, public.team_item_by_token(p_token)) for update;
  -- Se vuelve a mirar: otra persona ha podido responder mientras se esperaba.
  if not found or (shared is not null and it.team_state is distinct from 'unclaimed') then
    raise exception 'Este enlace ya no sirve' using errcode = '42501';
  end if;

  addr := lower(btrim(it.contributor_email));
  if shared is not null then
    -- Con un enlace copiado, el correo de contacto lo dice quien responde.
    addr := lower(btrim(coalesce(payload ->> 'contributor_email', '')));
    if length(addr) > 200 or addr !~ '^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$' then
      raise exception 'Escriban un correo de contacto válido' using errcode = '22023';
    end if;
  elsif addr is null then
    raise exception 'Este enlace ya no sirve' using errcode = '42501';
  end if;

  if it.team_state = 'unclaimed' and (payload ->> 'updated_at')::timestamptz is not distinct from it.updated_at then
    update public.items set
      contributor_email = case when shared is null then contributor_email else addr end,
      -- Con su permiso, una ficha oculta pasa también a «Por verificar».
      status = case when payload #> '{consents,publication}' = 'true'::jsonb then 'active' else status end,
      returned_at = null
    where id = it.id returning updated_at into stamp;
    payload := payload || jsonb_build_object('updated_at', stamp);
  end if;

  perform set_config('av.link_email', addr, true);
  res := public.submit_item_change(it.id, payload);
  perform set_config('av.link_email', '', true);
  return res;
end;
$$;

-- Pedir que se elimine, con un enlace copiado. Se oculta y lo decide el equipo,
-- como las peticiones que llegan desde el mapa. La llama la función team-items.
--   notify: hay algo nuevo que el equipo debe saber.
create or replace function public.ask_remove_team_item(p_token uuid, p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it    public.items%rowtype;
  addr  text := lower(btrim(p_email));
  hides boolean;
begin
  perform pg_advisory_xact_lock(hashtext('team_item_claims'));
  select * into it from public.items where id = public.team_item_by_share(p_token) for update;
  if not found or it.team_state is distinct from 'unclaimed' then return null; end if;
  if exists (select 1 from public.team_item_claims where item_id = it.id and kind = 'delete' and status = 'review') then
    return jsonb_build_object('name', it.name, 'hid', it.status <> 'active', 'notify', false);
  end if;
  -- La que el equipo devolvió al mapa no se vuelve a ocultar sola.
  hides := it.status = 'active' and not exists (
    select 1 from public.team_item_claims where item_id = it.id and hid and status = 'denied');
  insert into public.team_item_claims (item_id, kind, email, status, hid, confirmed_at)
  values (it.id, 'delete', addr, 'review', hides, now());
  if hides then
    update public.items set status = 'hidden',
      verification_notes = concat_ws(E'\n', nullif(verification_notes, ''),
        to_char(now() at time zone 'Atlantic/Canary', 'DD/MM/YYYY') || ': pidieron quitarla del mapa.')
     where id = it.id;
  end if;
  return jsonb_build_object('name', it.name, 'kind', 'delete', 'email', addr,
    'hid', hides or it.status <> 'active', 'notify', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Devolver con observaciones una ficha sin respuesta
-- ---------------------------------------------------------------------
-- La llama la función team-items, que comprueba el permiso y manda el correo.
-- Deja la ficha «Pendiente de corregir» y apunta el envío antes de hacerlo.
--   result  ready  hay que escribir a la entidad (first: aún no tenía noticias)
--           noted  no hay correo: las observaciones van en el mensaje para copiar
--           same | soon  no se repite: es el mismo texto, o ya se le escribieron
--                        observaciones en las últimas 24 horas
--           gone   ya respondió, o está rechazada
--   before  cómo estaba, para deshacerlo si el correo no sale
create or replace function public.return_team_item(p_item text, p_note text, p_by uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it   public.items%rowtype;
  l    public.team_item_links%rowtype;
  note text := nullif(btrim(coalesce(p_note, '')), '');
  mail text;
begin
  if note is null then
    raise exception 'Escriban qué hay que corregir' using errcode = '22023';
  end if;
  if length(note) > 4000 then
    raise exception 'Las observaciones son demasiado largas' using errcode = '22023';
  end if;
  select * into it from public.items where id = p_item for update;
  if not found or it.team_state is distinct from 'unclaimed' or it.verification_status <> 'pending' then
    return jsonb_build_object('result', 'gone');
  end if;
  select * into l from public.team_item_links where item_id = it.id for update;
  mail := nullif(btrim(coalesce(it.contributor_email, '')), '');

  if mail is not null and l.notes_sent_at is not null then
    if it.returned_at is not null and note = it.return_note then
      return jsonb_build_object('result', 'same', 'at', l.notes_sent_at);
    elsif l.notes_sent_at > now() - interval '1 day' then
      return jsonb_build_object('result', 'soon', 'at', l.notes_sent_at);
    end if;
  end if;

  update public.items set returned_at = now(), return_note = note, returned_by = p_by where id = it.id;
  if mail is null then return jsonb_build_object('result', 'noted'); end if;
  update public.team_item_links set
    notes_sent_at = now(),
    sent_at = coalesce(sent_at, now()),
    sent_to = case when sent_at is null then mail else sent_to end,
    sent_by = case when sent_at is null then p_by else sent_by end
  where item_id = it.id;
  return jsonb_build_object('result', 'ready', 'first', l.sent_at is null, 'before', jsonb_build_object(
    'item', jsonb_build_object('returned_at', it.returned_at, 'return_note', it.return_note, 'returned_by', it.returned_by),
    'link', jsonb_build_object('notes_sent_at', l.notes_sent_at, 'sent_at', l.sent_at, 'sent_to', l.sent_to, 'sent_by', l.sent_by)));
end;
$$;

revoke all on function public.share_team_item(text, boolean), public.revoke_team_item_share(text),
  public.team_item_by_share(uuid), public.ask_remove_team_item(uuid, text),
  public.return_team_item(text, text, uuid) from public, anon, authenticated;
grant execute on function public.share_team_item(text, boolean), public.revoke_team_item_share(text) to authenticated;
grant execute on function public.ask_remove_team_item(uuid, text), public.return_team_item(text, text, uuid) to service_role;
