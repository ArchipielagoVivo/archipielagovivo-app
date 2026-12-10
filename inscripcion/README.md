# Inscripción

Formulario por pasos que da de alta personas y colectivos directamente en
Supabase. La ficha sale en el mapa al momento como *pendiente de verificación*.

- Preguntas y opciones: `forms/persona.json` y `forms/entidad.json` (la página muestra un selector y abre `?tipo=persona` o `?tipo=entidad`). Para añadir otro tipo: nuevo JSON en `forms/` y su nombre en `MAPA_CONFIG.formTypes`.
- Configuración de la instancia (URL y clave anon de Supabase): `../config/instance.js`
- Detalles y puesta en marcha: [`docs/inscripcion-y-verificacion.md`](../docs/inscripcion-y-verificacion.md)

Prueba local: `python3 -m http.server` en la raíz del repo y abrir `/inscripcion/`.
