-- ARCHIPIÉLAGO VIVO · El campo «Vídeo» pasa a «Videopresentación» (va a la TV).
-- Solo cambia la etiqueta y la ayuda si siguen como venían de serie.
update public.item_types t
set fields = (
  select jsonb_agg(
           case when f->>'key' = 'video' and coalesce(f->>'label', '') = 'Vídeo' and not (f ? 'help')
                then f || '{"label": "Videopresentación", "help": "Pega el enlace a un vídeo corto donde te presentes o presentes tu proyecto. Mejor si dura hasta 2 minutos; como máximo, 5. Lo pondremos en Archipiélago Vivo TV. Si no tienes, déjalo en blanco.", "help_link": "https://tv.archipielagovivo.org", "help_link_label": "Ver Archipiélago Vivo TV"}'::jsonb
                else f end
           order by ord)
  from jsonb_array_elements(t.fields) with ordinality as e(f, ord)
)
where t.slug in ('entidad', 'persona')
  and exists (select 1 from jsonb_array_elements(t.fields) f where f->>'key' = 'video');
