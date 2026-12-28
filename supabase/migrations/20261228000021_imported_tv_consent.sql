-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Permisos de emisión de las fichas traídas de la hoja
--
-- En el formulario anterior la única respuesta afirmativa a la pregunta del
-- vídeo era: «Sí, autorizo la publicación del vídeo en el canal de YouTube
-- de Archipiélago Vivo en modo no listado, con la finalidad de incorporarlo
-- a Archipiélago Vivo TV y vincularlo a esta ficha». Se guardó con
-- purpose = 'youtube', que la TV no miraba.
--
-- Ahora vale también ese permiso, si el texto aceptado nombra la TV. El del
-- formulario actual no la nombra y sigue sin contar. No se crea ningún
-- permiso: si la persona retira el suyo en «Mi ficha», el vídeo deja de salir.
-- =====================================================================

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
           or (c.purpose in ('publication', 'youtube') and c.consent_text ilike '%Archipiélago Vivo TV%'))
  );

-- Algunas filas de _consents guardaban solo la pregunta. Se completa con la
-- respuesta que consta en form_responses. Solo las vigentes que vinieron de la hoja.
update public.consents c
   set consent_text = concat_ws(E'\n', c.consent_text,
         'Respuesta afirmativa: Sí, autorizo la publicación del vídeo en el canal de YouTube de Archipiélago Vivo en modo no listado, con la finalidad de incorporarlo a Archipiélago Vivo TV y vincularlo a esta ficha.'),
       notes = concat_ws(' · ', c.notes, 'Respuesta completada desde form_responses')
  from public.imported_items m
 where m.item_id = c.item_id
   and c.purpose = 'youtube'
   and c.source = 'form'
   and c.status = 'granted'
   and c.withdrawn_at is null
   and c.granted_at < m.imported_at
   and coalesce(c.consent_text, '') not ilike '%Archipiélago Vivo TV%';

-- Una ficha traía solo el identificador de YouTube en vez del enlace. Sin
-- triggers, para no mover las fechas.
alter table public.items disable trigger user;
update public.items
   set data = jsonb_set(data, '{video}', '"https://www.youtube.com/watch?v=94EwyulpD7s"')
 where source = 'import' and data ->> 'video' = '94EwyulpD7s';
alter table public.items enable trigger user;
