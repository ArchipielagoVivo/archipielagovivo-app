-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Cada isla, una sola vez
--
-- La importación trajo de la hoja «Tenerife (Sin Municipio)» y las demás,
-- que son lo mismo que «Tenerife». Lo que las use pasa a la isla y se borran.
-- Sin triggers, para no mover fechas ni avisar a nadie.
-- =====================================================================

create temporary table duplicadas on commit drop as
select d.id, d.label, i.id as isla_id, i.label as isla
from public.locations d
join public.locations i on i.level = 'area' and i.id <> d.id and i.label = d.area
where d.level = 'area' and d.label = d.area || ' (Sin Municipio)';

alter table public.items disable trigger user;
update public.items t
   set location_id = d.isla_id,
       area = d.isla,
       locality = null,
       location_text = case when t.location_text = d.label then d.isla else t.location_text end
  from duplicadas d
 where t.location_id = d.id;
alter table public.items enable trigger user;

-- Cambios propuestos en «Mi ficha», que guardan el nombre del lugar.
alter table public.item_changes disable trigger user;
update public.item_changes c
   set changes = jsonb_set(c.changes, '{location}',
         replace((c.changes -> 'location')::text, ' (Sin Municipio)"', '"')::jsonb)
 where (c.changes -> 'location')::text like '% (Sin Municipio)"%';
alter table public.item_changes enable trigger user;

delete from public.locations l using duplicadas d where l.id = d.id;
