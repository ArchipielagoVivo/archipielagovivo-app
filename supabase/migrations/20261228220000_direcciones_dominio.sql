-- ARCHIPIÉLAGO VIVO · Las páginas pasan a archipielagovivo.org.
-- La dirección antigua redirige a la nueva, así que lo ya publicado en redes
-- sigue funcionando; aquí se cambia lo que todavía no ha salido.
update public.settings
   set public_map_url = 'https://archipielagovivo.org/map/'
 where rtrim(public_map_url, '/') = 'https://archipielagovivo.github.io/archipielagovivo-app/map';

-- Anuncios aún sin publicar.
update public.announcements
   set body = replace(body, 'https://archipielagovivo.github.io/archipielagovivo-app/', 'https://archipielagovivo.org/')
 where status in ('draft', 'approved')
   and body like '%https://archipielagovivo.github.io/archipielagovivo-app/%';

-- Enlaces dentro de las entradas del blog.
update public.posts
   set body = replace(body, 'https://archipielagovivo.github.io/archipielagovivo-app/', 'https://archipielagovivo.org/')
 where body like '%https://archipielagovivo.github.io/archipielagovivo-app/%';
