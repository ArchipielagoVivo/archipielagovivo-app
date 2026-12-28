-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Videopresentaciones para Archipiélago Vivo TV
--
-- La vista tv_videos es lo único que lee la TV. Un vídeo sale si:
--   · la ficha está en el mapa y verificada;
--   · el vídeo es de YouTube y no se marcó como privado;
--   · hay permiso para la TV: el texto que aceptó la persona nombra
--     Archipiélago Vivo TV, o el equipo anotó el permiso (purpose = 'tv');
--   · el equipo comprobó en el panel la duración de ese mismo vídeo
--     y no pasa de 5 minutos (con unos segundos de margen).
-- =====================================================================

alter table public.items
  add column if not exists tv_video_id         text,
  add column if not exists tv_duration_seconds int check (tv_duration_seconds > 0);

comment on column public.items.tv_video_id is
  'Vídeo de YouTube cuya duración se comprobó. Si cambia el enlace, hay que volver a comprobarlo.';

-- Identificador de un enlace de YouTube, o null si no lo es.
create or replace function public.youtube_video_id(url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select substring(trim(url) from
    '^(?:https?://)?(?:www\.|m\.|music\.)?(?:youtu\.be/|youtube(?:-nocookie)?\.com/(?:watch\?(?:[^#]*&)?v=|shorts/|embed/|live/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])');
$$;

create or replace view public.tv_videos
with (security_barrier = true)
as
select
  p.id,
  p.name,
  p.area,
  p.locality,
  p.img,
  i.tv_video_id         as youtube_id,
  i.tv_duration_seconds as duration_seconds,
  p.verified_at
from public.public_items p
join public.items i on i.id = p.id
where p.verification_status = 'verified'
  and i.tv_video_id = public.youtube_video_id(p.data ->> 'video')
  and i.tv_duration_seconds <= 305
  and exists (
    select 1 from public.consents c
    where c.item_id = p.id
      and c.status = 'granted'
      and c.withdrawn_at is null
      and (c.purpose = 'tv'
           or (c.purpose = 'publication' and c.consent_text ilike '%Archipiélago Vivo TV%'))
  );

grant execute on function public.youtube_video_id(text) to anon, authenticated;
grant select on public.tv_videos to anon, authenticated, service_role;
