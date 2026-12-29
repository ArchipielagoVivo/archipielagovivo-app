-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Bienvenidas pendientes: aprobadas, una al día
--
-- Pedido por el equipo: las bienvenidas que esperan en «Por revisar»
-- (sobre todo las de las fichas que ya estaban antes del panel) quedan
-- aprobadas y salen una al día, a la hora de Ajustes (social_post_hour),
-- empezando por la próxima. Las ya publicadas no se tocan.
-- Se pueden devolver a «Por revisar» o cambiar de fecha desde Difusión.
--
-- Además, WhatsApp deja de tener textos de difusión: no hay forma de
-- publicar ahí y la comunidad se ha pasado a Telegram. Los borradores de
-- WhatsApp que quedan se descartan y no se crean más.
-- =====================================================================

with queue as (
  select a.id,
         row_number() over (order by a.scheduled_for nulls last, a.created_at, a.id) - 1 as n
    from public.announcements a
   where a.channel = 'social'
     and a.status = 'draft'
     and a.published_at is null
)
update public.announcements a
   set status = 'approved',
       scheduled_for = public.next_social_slot() + make_interval(days => q.n::int),
       error = null
  from queue q
 where q.id = a.id;

update public.announcements
   set status = 'skipped', error = 'WhatsApp ya no se usa para la difusión'
 where channel = 'whatsapp' and status in ('draft', 'approved');

-- No crear más borradores de WhatsApp (los crea el aviso al verificar).
create or replace function public.announcements_no_whatsapp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.channel = 'whatsapp' then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists announcements_no_whatsapp on public.announcements;
create trigger announcements_no_whatsapp
  before insert on public.announcements
  for each row execute function public.announcements_no_whatsapp();
