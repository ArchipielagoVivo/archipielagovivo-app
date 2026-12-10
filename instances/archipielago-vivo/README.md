# Instancia: Archipiélago Vivo

Lo único específico de Archipiélago Vivo sobre el kit genérico:

- `instance.js`: marca, encuadre del mapa, capas por isla y textos. En este repositorio se usa como `config/instance.js`.
- `locations.sql`: islas y la región por defecto «Canarias». Los municipios se importan desde la hoja `_locations`.

Migración desde la Google Sheet:

```bash
node scripts/migrate-from-sheets.mjs --dir ../export --img-dir ../img --default-location "Canarias" --dry-run
```
