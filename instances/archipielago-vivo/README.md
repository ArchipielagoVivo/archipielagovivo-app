# Instancia: Archipiélago Vivo

Lo único específico de Archipiélago Vivo sobre el kit genérico:

- `instance.js`: marca, encuadre del mapa, capas por isla y textos. En este repositorio se usa como `config/instance.js`.
- `types.sql`: los dos tipos que se mapean, **persona** y **entidad**, con los mismos campos que la hoja `data`.
- `locations.sql`: islas y la región por defecto «Canarias». Los municipios se importan desde la hoja `_locations`.
- `migrate-from-sheets.mjs`: migración desde la Google Sheet y el repositorio de imágenes.
- `forms/` y `settings.sql`: personalización del formulario y la difusión (hilo de inscripción).

## Puesta en marcha

1. En Supabase, ejecuta las migraciones de `supabase/migrations/` y después `types.sql` y `locations.sql` de esta carpeta.
2. Descarga como CSV las hojas `data`, `_locations` y `_consents`, y guárdalas **fuera del repositorio** (contienen datos personales).
3. Ensayo:

   ```bash
   node instances/archipielago-vivo/migrate-from-sheets.mjs --dir ../export --img-dir ../img --default-location "Canarias" --dry-run
   ```

4. Migración real, con la clave `service_role` solo en tu ordenador:

   ```bash
   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node instances/archipielago-vivo/migrate-from-sheets.mjs --dir ../export --img-dir ../img --default-location "Canarias"
   ```

Los ID se conservan, así que los enlaces antiguos `?feature=ID` siguen abriendo la ficha.
