-- ARCHIPIÉLAGO VIVO · Dirección del mapa nuevo en los enlaces de correos y redes.
-- Solo cambia el valor si sigue siendo el de serie (https://archipielagovivo.org/map/,
-- que aún no existe). Se puede cambiar después en el panel → Ajustes.
update public.settings
   set public_map_url = 'https://archipielagovivo.github.io/archipielagovivo-app/map/'
 where public_map_url = 'https://archipielagovivo.org/map/';

-- Anuncios aún sin publicar que llevaban la dirección antigua.
update public.announcements
   set body = replace(body, 'https://archipielagovivo.org/map/', 'https://archipielagovivo.github.io/archipielagovivo-app/map/')
 where status in ('draft', 'approved')
   and body like '%https://archipielagovivo.org/map/%';
