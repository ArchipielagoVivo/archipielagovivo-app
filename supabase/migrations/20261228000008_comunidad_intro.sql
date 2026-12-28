-- ARCHIPIÉLAGO VIVO · Párrafo que explica el paso «Comunidad» del formulario
-- (campos «Necesita» y «Ofrece»). No pisa un texto ya puesto desde el panel.
update public.item_types t
set fields = (
  select jsonb_agg(
           case when f->>'key' = 'needs' and not (f ? 'section_intro')
                then f || jsonb_build_object('section_intro',
                  'Esta parte sirve para que las personas y entidades del mapa puedan ayudarse. En «Necesita», marca lo que te vendría bien recibir; en «Ofrece», lo que puedes compartir con el resto. Se verá en tu ficha del mapa, salvo que lo marques como privado en el último paso. No te compromete a nada y puedes dejarlo en blanco.')
                else f end
           order by ord)
  from jsonb_array_elements(t.fields) with ordinality as e(f, ord)
)
where t.slug in ('entidad', 'persona')
  and exists (select 1 from jsonb_array_elements(t.fields) f where f->>'key' = 'needs');
