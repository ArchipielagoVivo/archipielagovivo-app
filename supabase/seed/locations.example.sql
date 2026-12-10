-- PLANTILLA: define aquí tu territorio.
--   level 'region'   → todo el territorio (exactamente una fila con is_default = true)
--   level 'area'     → zonas grandes (provincia, comarca, isla…)
--   level 'locality' → municipios, barrios, pueblos
--   layer            → capa del mapa (debe existir en config/instance.js → map.layers)
-- Coordenadas en grados decimales (puedes sacarlas de openstreetmap.org con clic derecho → "Mostrar dirección").
insert into public.locations (label, area, locality, layer, level, lat, lon, is_default) values
  ('Mi territorio', null,      null,        'general', 'region',   40.4168, -3.7038, true),
  ('Zona Norte',    'Norte',   null,        'norte',   'area',     40.6000, -3.7000, false),
  ('Pueblo Ejemplo','Norte',   'Pueblo Ejemplo', 'norte', 'locality', 40.6500, -3.6500, false)
on conflict (label_key) do nothing;
