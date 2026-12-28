-- Personas suscritas: miembros de la red sin ficha.
--
-- La página boletin/ deja elegir boletín, comunidad de Telegram o ambos. Son
-- permisos distintos y cada uno guarda su fecha y su texto:
--   confirmed_at, consent_text     boletín (como hasta ahora)
--   community_at, community_text   comunidad
-- `requested` es lo que se ha pedido y aún no se ha confirmado por correo.

alter table public.newsletter_signups
  add column if not exists requested      text[] not null default '{newsletter}',
  add column if not exists community_at   timestamptz,
  add column if not exists community_text text,
  alter column consent_text drop not null;

alter table public.newsletter_signups drop constraint if exists newsletter_signups_requested_check;
alter table public.newsletter_signups add constraint newsletter_signups_requested_check
  check (requested <@ '{newsletter,community}' and cardinality(requested) > 0);

-- Lo que ve el equipo en el panel: solo lo confirmado. Si con ese correo hay
-- alguna ficha, va su nombre, para no contar dos veces a la misma persona.
create or replace function public.list_subscribers()
returns table (email text, newsletter_at timestamptz, community_at timestamptz,
               item_id text, item_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.email, s.confirmed_at, s.community_at, i.id, i.name
    from public.newsletter_signups s
    left join lateral (
      select x.id, x.name from public.items x
       where lower(btrim(x.contributor_email)) = s.email
       order by x.status = 'active' desc, x.id
       limit 1
    ) i on true
   where public.is_staff()
     and (s.confirmed_at is not null or s.community_at is not null)
   order by greatest(s.confirmed_at, s.community_at) desc;
$$;

revoke all on function public.list_subscribers() from public, anon;
grant execute on function public.list_subscribers() to authenticated;
