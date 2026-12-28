-- =====================================================================
-- Fichas de oficio: reclamarlas o quitarlas sin correo con el que contrastar
-- =====================================================================
-- Desde el mapa, quien dice que la entidad es suya deja su correo y lo
-- confirma. Después:
--   aceptar   Si la ficha no tiene correo de contacto y el confirmado es del
--             dominio de la web publicada, entra directamente. Si no, recibe
--             un código, lo pone en su web o red, y lo comprueba el equipo.
--   eliminar  Si la ficha no tiene correo de contacto, se oculta al momento.
--             El equipo decide después si se borra o vuelve al mapa.
-- Si la ficha sí tiene correo de contacto, nada es automático.
-- Todo pasa por la función team-items; desde el navegador solo se lee.
-- =====================================================================

create table public.team_item_claims (
  id           bigint generated always as identity primary key,
  item_id      text not null references public.items (id) on delete cascade on update cascade,
  kind         text not null check (kind in ('accept', 'delete')),
  email        text not null,                 -- vacío cuando ya no hace falta
  token        uuid not null unique default gen_random_uuid(),
  code         text not null default 'AV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  status       text not null default 'sent' check (status in ('sent', 'review', 'done', 'denied')),
  place        text,                          -- dónde dicen que han puesto el código
  hid          boolean not null default false, -- esta petición ocultó la ficha
  mails        smallint not null default 1,
  requested_at timestamptz not null default now(),
  confirmed_at timestamptz,
  resolved_at  timestamptz,
  resolved_by  uuid references auth.users (id) on delete set null
);
create index team_item_claims_item_idx on public.team_item_claims (item_id);
alter table public.team_item_claims enable row level security;
revoke all on public.team_item_claims from anon, authenticated;
grant all on public.team_item_claims to service_role;
-- El token no se enseña: abre la petición de otra persona.
grant select (id, item_id, kind, email, code, status, place, hid, requested_at, confirmed_at, resolved_at)
  on public.team_item_claims to authenticated;
create policy team_item_claims_admin on public.team_item_claims
  for select to authenticated using (public.is_admin());

-- Al fusionar dos fichas, las peticiones pasan a la que queda.
create or replace function public.move_claims_on_merge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.team_item_claims set item_id = new.item_id where item_id = new.old_id;
  return new;
end;
$$;
create trigger merged_items_move_claims after insert on public.merged_items
  for each row execute function public.move_claims_on_merge();

-- La ficha que se puede reclamar desde el mapa. Sigue a la que queda si se unió.
create or replace function public.claimable_item(p_item text)
returns public.items
language sql
stable
security definer
set search_path = ''
as $$
  select i.* from public.items i
  where i.id = coalesce((select m.item_id from public.merged_items m where m.old_id = upper(btrim(p_item))), upper(btrim(p_item)))
    and i.team_state = 'unclaimed' and i.verification_status = 'pending' and i.status = 'active';
$$;

-- Lo que necesita la página: el nombre y si hay correo al que mandar el enlace,
-- sin decir cuál.
create or replace function public.team_item_contact(p_item text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('name', i.name, 'contact', i.contributor_email is not null)
  from public.claimable_item(p_item) i where i.id is not null;
$$;

-- El correo demuestra que es de la entidad solo si su dominio es justo el de la
-- portada de su web. Nunca con correos gratuitos ni con webs que alojan a
-- muchas entidades: ahí cualquiera puede tener una dirección.
create or replace function public.email_matches_site(p_email text, p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    m[1] = split_part(lower(btrim(p_email)), '@', 2)
    and m[1] !~ '(^|\.)(gmail|googlemail|google|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|gmx|mail|proton|protonmail|pm|tutanota|tuta|zoho|yandex|fastmail|hey|posteo|mailbox|riseup|autistici|inventati|disroot|telefonica|movistar|orange|vodafone|terra|ya|wordpress|blogspot|blogger|wix|wixsite|weebly|webnode|jimdo|jimdofree|jimdosite|squarespace|godaddysites|github|gitlab|linktr|facebook|instagram|youtube|tiktok|linkedin|telegram|ull|ulpgc|gobiernodecanarias)\.[a-z.]+$',
    false)
  from (select regexp_match(lower(btrim(p_url)), '^(?:https?://)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/?(?:index\.[a-z]+|[a-z]{2}/?)?$') as m) x;
$$;

-- → { result: sent, token, name, email } | { result: again | limit | gone }
create or replace function public.request_item_claim(p_item text, p_kind text, p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  it   public.items%rowtype;
  c    public.team_item_claims%rowtype;
  addr text := lower(btrim(p_email));
  who  text := regexp_replace(addr, '\+[^@]*@', '@');
begin
  perform pg_advisory_xact_lock(hashtext('team_item_claims'));
  delete from public.team_item_claims
   where (status = 'sent' and requested_at < now() - interval '7 days')
      or (status = 'review' and kind = 'accept' and place is null and confirmed_at < now() - interval '30 days');
  -- La fila se queda, sin el correo: así una ficha devuelta al mapa no se
  -- vuelve a ocultar sola.
  update public.team_item_claims set email = '', place = null
   where status in ('done', 'denied') and email <> '' and resolved_at < now() - interval '90 days';

  it := public.claimable_item(p_item);
  if it.id is null then return jsonb_build_object('result', 'gone'); end if;

  select * into c from public.team_item_claims
   where item_id = it.id and kind = p_kind and email = addr and status in ('sent', 'review');
  if found then
    if c.requested_at > now() - interval '10 minutes' then return jsonb_build_object('result', 'again'); end if;
    if c.mails >= 3 then return jsonb_build_object('result', 'limit'); end if;
    update public.team_item_claims set mails = mails + 1, requested_at = now() where id = c.id;
  else
    if (select count(*) from public.team_item_claims x where regexp_replace(x.email, '\+[^@]*@', '@') = who and x.requested_at > now() - interval '1 day') >= 3
       or (select count(*) from public.team_item_claims x where x.item_id = it.id and x.requested_at > now() - interval '1 day') >= 5
       or (select count(*) from public.team_item_claims x where x.requested_at > now() - interval '1 hour') >= 40 then
      return jsonb_build_object('result', 'limit');
    end if;
    insert into public.team_item_claims (item_id, kind, email) values (it.id, p_kind, addr) returning * into c;
  end if;
  return jsonb_build_object('result', 'sent', 'token', c.token, 'name', it.name, 'email', addr);
end;
$$;

-- Lo que ve quien abre el enlace de su correo. Con p_confirm, además lo confirma.
--   ficha: el enlace propio de la ficha, solo si entra directamente.
--   notify: hay algo nuevo que el equipo debe saber.
create or replace function public.item_claim(p_token uuid, p_confirm boolean default false, p_place text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c      public.team_item_claims%rowtype;
  it     public.items%rowtype;
  who    text;
  notify boolean := false;
  ficha  uuid;
begin
  perform pg_advisory_xact_lock(hashtext('team_item_claims'));
  select * into c from public.team_item_claims where token = p_token;
  if not found or (c.status = 'sent' and c.requested_at < now() - interval '7 days') then return null; end if;
  select * into it from public.items where id = c.item_id for update;
  who := regexp_replace(c.email, '\+[^@]*@', '@');

  if p_confirm and c.status = 'sent' then
    -- Entretanto la entidad ha podido responder, o el equipo ocultarla.
    if (public.claimable_item(it.id)).id is null then return null; end if;
    if c.kind = 'accept' and it.contributor_email is null and not coalesce('url' = any (it.private_fields), false)
       and public.email_matches_site(c.email, it.data ->> 'url') then
      update public.items set contributor_email = c.email where id = it.id;
      update public.team_item_claims set status = 'done', confirmed_at = now(), resolved_at = now() where id = c.id returning * into c;
      select token into ficha from public.team_item_links where item_id = it.id;
    else
      -- Ocultar una ficha ajena tiene que servir de poco: dos por correo al mes,
      -- diez al día en total, y nunca otra vez la que el equipo devolvió al mapa.
      c.hid := c.kind = 'delete' and it.contributor_email is null
        and not exists (select 1 from public.team_item_claims x where x.item_id = it.id and x.hid and x.status = 'denied')
        and (select count(*) from public.team_item_claims x where x.hid and regexp_replace(x.email, '\+[^@]*@', '@') = who and x.confirmed_at > now() - interval '30 days') < 2
        and (select count(*) from public.team_item_claims x where x.hid and x.confirmed_at > now() - interval '1 day') < 10;
      if c.hid then
        update public.items set status = 'hidden',
          verification_notes = concat_ws(E'\n', nullif(verification_notes, ''),
            to_char(now() at time zone 'Atlantic/Canary', 'DD/MM/YYYY') || ': pidieron quitarla del mapa.')
         where id = it.id;
      end if;
      update public.team_item_claims set status = 'review', confirmed_at = now(), hid = c.hid where id = c.id returning * into c;
      notify := c.kind = 'delete';
    end if;
  end if;

  if c.status = 'review' and c.kind = 'accept' and nullif(btrim(p_place), '') is not null then
    notify := c.place is null;
    update public.team_item_claims set place = left(btrim(p_place), 300) where id = c.id returning * into c;
  end if;

  return jsonb_build_object('kind', c.kind, 'status', c.status, 'name', it.name, 'email', c.email, 'hid', c.hid,
    'code', case when c.status = 'review' and c.kind = 'accept' then c.code end, 'place', c.place, 'ficha', ficha, 'notify', notify);
end;
$$;

-- La decisión del equipo. Borrar la ficha lo hace la función team-items, que
-- también quita la imagen; aquí, lo demás.
create or replace function public.resolve_item_claim(p_id bigint, p_approve boolean, p_by uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c  public.team_item_claims%rowtype;
  it public.items%rowtype;
begin
  select * into c from public.team_item_claims where id = p_id for update;
  if not found or c.status <> 'review' then raise exception 'Esta petición ya está resuelta'; end if;
  select * into it from public.items where id = c.item_id for update;
  if p_approve and (it.team_state is distinct from 'unclaimed' or it.verification_status <> 'pending') then
    raise exception 'La ficha ya no está sin respuesta: descarten la petición';
  end if;

  if c.kind = 'accept' and p_approve then
    update public.items set contributor_email = c.email where id = it.id;
  elsif c.kind = 'delete' and p_approve then
    return jsonb_build_object('item', it.id, 'kind', c.kind, 'email', c.email, 'name', it.name);
  end if;
  update public.team_item_claims set status = case when p_approve then 'done' else 'denied' end, resolved_at = now(), resolved_by = p_by where id = c.id;
  -- Vuelve al mapa si la ocultó una petición y no queda otra por decidir.
  if it.status = 'hidden' and it.team_state = 'unclaimed'
     and exists (select 1 from public.team_item_claims x where x.item_id = it.id and x.hid and x.confirmed_at is not null and (x.id = c.id or c.kind = 'accept'))
     and (c.kind = 'accept' and p_approve or c.kind = 'delete'
          and not exists (select 1 from public.team_item_claims x where x.item_id = it.id and x.hid and x.status = 'review')) then
    update public.items set status = 'active' where id = it.id;
  end if;
  return jsonb_build_object('item', it.id, 'kind', c.kind, 'email', c.email, 'name', it.name,
    'ficha', (select token from public.team_item_links where item_id = it.id and p_approve));
end;
$$;

revoke all on function public.move_claims_on_merge(), public.claimable_item(text), public.team_item_contact(text),
  public.email_matches_site(text, text), public.request_item_claim(text, text, text),
  public.item_claim(uuid, boolean, text), public.resolve_item_claim(bigint, boolean, uuid) from public, anon, authenticated;
grant execute on function public.team_item_contact(text) to anon, authenticated;
grant execute on function public.request_item_claim(text, text, text), public.item_claim(uuid, boolean, text),
  public.resolve_item_claim(bigint, boolean, uuid) to service_role;
