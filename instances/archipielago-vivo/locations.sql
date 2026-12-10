-- Territorio de Archipiélago Vivo: islas + región por defecto.
-- Los municipios se importan desde la hoja _locations con
-- scripts/migrate-from-sheets.mjs (o se añaden desde el panel).
insert into public.locations (label, area, locality, layer, level, lat, lon, is_default) values
  ('Canarias',      null,            null, 'canarias',      'region', 28.2900, -15.7000, true),
  ('El Hierro',     'El Hierro',     null, 'el-hierro',     'area',   27.7400, -18.0200, false),
  ('La Gomera',     'La Gomera',     null, 'la-gomera',     'area',   28.1000, -17.2300, false),
  ('La Palma',      'La Palma',      null, 'la-palma',      'area',   28.6800, -17.8600, false),
  ('Tenerife',      'Tenerife',      null, 'tenerife',      'area',   28.2900, -16.6200, false),
  ('Gran Canaria',  'Gran Canaria',  null, 'gran-canaria',  'area',   27.9600, -15.6000, false),
  ('Fuerteventura', 'Fuerteventura', null, 'fuerteventura', 'area',   28.3600, -14.0500, false),
  ('Lanzarote',     'Lanzarote',     null, 'lanzarote',     'area',   29.0400, -13.6300, false),
  ('La Graciosa',   'La Graciosa',   null, 'la-graciosa',   'area',   29.2500, -13.5000, false)
on conflict (label_key) do nothing;
