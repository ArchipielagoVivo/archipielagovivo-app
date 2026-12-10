-- PLANTILLA: define aquí lo que vas a mapear. Un tipo por cada cosa distinta.
-- También se pueden crear y editar desde el panel (pestaña «Tipos»).
-- Campos: ver el comentario de public.item_types en la migración init.

insert into public.item_types (slug, label, label_plural, icon, color, sort, requires_publication_consent, public_precision, fields) values
(
  'punto-recogida', 'Punto de recogida', 'Puntos de recogida', '♻️', '#2e7d32', 10,
  false,          -- no representa a una persona: no hace falta consentimiento de publicación
  'exact',
  '[
    {"key": "residuos", "label": "Qué recoge", "type": "multiselect", "options": ["Vidrio", "Papel", "Envases", "Orgánico", "Ropa", "Aceite", "Pilas"], "required": true, "section": "Qué es"},
    {"key": "horario", "label": "Horario", "type": "text", "section": "Qué es", "placeholder": "24 h, L-V 8:00-14:00…"},
    {"key": "estado", "label": "Estado", "type": "select", "options": ["Funciona", "Lleno a menudo", "Roto"], "section": "Qué es"},
    {"key": "notas", "label": "Notas", "type": "textarea", "section": "Qué es"}
  ]'::jsonb
),
(
  'iniciativa', 'Iniciativa', 'Iniciativas', '🌱', '#0f5c6e', 20,
  true, 'exact',
  '[
    {"key": "descripcion", "label": "Descripción", "type": "textarea", "required": true, "section": "Qué es"},
    {"key": "categoria", "label": "Categoría", "type": "select", "options": ["Cultura", "Medio ambiente", "Social", "Educación", "Otra"], "section": "Qué es"},
    {"key": "web", "label": "Web", "type": "url", "section": "Contacto"},
    {"key": "email", "label": "Correo", "type": "email", "can_be_private": true, "section": "Contacto"},
    {"key": "telefono", "label": "Teléfono", "type": "phone", "can_be_private": true, "section": "Contacto"},
    {"key": "instagram", "label": "Instagram", "type": "social", "section": "Contacto"}
  ]'::jsonb
)
on conflict (slug) do nothing;
