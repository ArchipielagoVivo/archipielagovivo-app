# Inscripción

Formulario por pasos generado a partir de los tipos de `public.item_types`
(personas, colectivos, puntos de recogida, herramientas…). Lo inscrito sale en
el mapa al momento como *pendiente de verificación*.

- Configuración de la instancia (URL y clave anon de Supabase, textos, consentimientos): `../config/instance.js`
- Detalles y puesta en marcha: [`docs/inscripcion-y-verificacion.md`](../docs/inscripcion-y-verificacion.md)

Prueba local: `python3 -m http.server` en la raíz del repo y abrir `/inscripcion/`.
Sin base de datos se puede probar con `MAPA_CONFIG.itemTypes = [...]`.
