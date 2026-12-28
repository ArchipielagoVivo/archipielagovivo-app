-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Imágenes de las fichas traídas de la hoja
--
-- La hoja guarda el enlace que escribió cada persona (a menudo una página
-- o un archivo de Drive, que no se pueden mostrar). El mapa anterior usaba
-- la imagen que el equipo preparó en img.archipielagovivo.org/<ID>/.
--
-- Solo toca fichas importadas cuya imagen nadie ha cambiado desde entonces.
-- Sin triggers: no es un cambio de contenido, así que no mueve las fechas.
-- =====================================================================

alter table public.items disable trigger user;

update public.items i
   set img = 'https://img.archipielagovivo.org/' || i.id || '/logo.webp'
 where i.source = 'import'
   and i.id in ('FXZLRGJA', 'HMFJLEVA', 'JFUKDKZZ', 'JSMMZTQN', 'JVBLTWKH', 'JWXCMAKP',
                'MTWRKGUZ', 'MUTUUUGK', 'NGMDUYNK', 'PEGVALFW', 'PXXUVUNB', 'QGWRYNHC',
                'SRXWGHJA', 'TXYCFTQD', 'UHZBLALY', 'WCPSPJUL', 'ZCDLDKPD')
   and (i.img is null or (i.img ~ '^https?://' and i.img not like '%/storage/v1/object/%'))
   and not exists (select 1 from public.item_changes h where h.item_id = i.id and h.changes ? 'img');

-- Lo que escribieron como imagen es una página web: queda anotado para el equipo.
update public.items i
   set verification_notes = concat_ws(E'\n', i.verification_notes, 'Falta la imagen. Enlace que dieron: ' || i.img),
       img = null
 where i.source = 'import'
   and i.id in ('TERDWKDB', 'XXENATDK')
   and i.img ~ '^https?://' and i.img not like '%/storage/v1/object/%'
   and not exists (select 1 from public.item_changes h where h.item_id = i.id and h.changes ? 'img');

alter table public.items enable trigger user;
