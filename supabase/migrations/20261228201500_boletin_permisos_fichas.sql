-- Boletín: quien marcó «novedades por correo» al inscribir su ficha.
--
-- Al preparar un borrador, su correo privado pasa a la lista de Brevo. Cada
-- dirección se añade una sola vez (queda en newsletter_item_contacts), así
-- que quien se da de baja en Brevo, o a quien el equipo quita allí, no vuelve
-- a entrar. Quien retira el permiso en «Mi ficha» sale de la lista.

create table if not exists public.newsletter_item_contacts (
  email     text primary key,
  result    text not null check (result in ('added', 'unsubscribed')),
  synced_at timestamptz not null default now()
);

alter table public.newsletter_item_contacts enable row level security;
revoke all on public.newsletter_item_contacts from anon, authenticated;
grant all on public.newsletter_item_contacts to service_role;

-- Direcciones con el permiso vigente en alguna ficha activa. Si una misma
-- dirección lo retiró después en otra ficha, no cuenta.
create or replace function public.newsletter_item_emails()
returns table (email text)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select lower(btrim(i.contributor_email)) as email,
           c.status = 'granted' and c.withdrawn_at is null and i.status = 'active' as ok,
           case when c.status in ('withdrawn', 'denied') then coalesce(c.withdrawn_at, c.granted_at) end as refused_at,
           c.granted_at
      from public.consents c
      join public.items i on i.id = c.item_id
     where c.purpose = 'newsletter'
       and i.contributor_email like '%_@_%'
  )
  select c.email
    from c
   group by c.email
  having bool_or(c.ok)
     and coalesce(max(c.refused_at), '-infinity') <= max(c.granted_at) filter (where c.ok);
$$;

-- Las que faltan por añadir.
create or replace function public.newsletter_item_pending()
returns table (email text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.email from public.newsletter_item_emails() e
   where not exists (select 1 from public.newsletter_item_contacts n where n.email = e.email);
$$;

-- Las que se añadieron por su ficha y ya no tienen el permiso, salvo que se
-- hayan apuntado después en la página del boletín.
create or replace function public.newsletter_item_withdrawn()
returns table (email text)
language sql
stable
security definer
set search_path = ''
as $$
  select n.email from public.newsletter_item_contacts n
   where n.result = 'added'
     and not exists (select 1 from public.newsletter_item_emails() e where e.email = n.email)
     and not exists (
       select 1 from public.newsletter_signups s
        where s.email = n.email
          and s.confirmed_at > coalesce((
            select max(c.withdrawn_at) from public.consents c
              join public.items i on i.id = c.item_id
             where c.purpose = 'newsletter' and lower(btrim(i.contributor_email)) = n.email), '-infinity'));
$$;

revoke all on function public.newsletter_item_emails(), public.newsletter_item_pending(),
  public.newsletter_item_withdrawn() from public, anon, authenticated;
grant execute on function public.newsletter_item_emails(), public.newsletter_item_pending(),
  public.newsletter_item_withdrawn() to service_role;
