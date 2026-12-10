-- Tipos de Archipiélago Vivo: personas y entidades (colectivos, proyectos, asociaciones…).
-- Mismos campos que la hoja «data» del sistema anterior, para migrar sin pérdidas.

with common as (
  select '[
    {"key": "format", "label": "Formato", "type": "text", "can_be_private": true, "section": "Qué es"},
    {"key": "category", "label": "Categoría", "type": "text", "can_be_private": true, "section": "Qué es"},
    {"key": "tags", "label": "Etiquetas", "type": "text", "can_be_private": true, "section": "Qué es"},
    {"key": "description", "label": "Descripción", "type": "textarea", "can_be_private": true, "section": "Qué es"},
    {"key": "mission", "label": "Propósito", "type": "textarea", "can_be_private": true, "section": "Qué es"},
    {"key": "activity", "label": "Actividad", "type": "textarea", "can_be_private": true, "section": "Qué hace"},
    {"key": "audience", "label": "Público", "type": "text", "can_be_private": true, "section": "Qué hace"},
    {"key": "territory", "label": "Territorio", "type": "text", "can_be_private": true, "section": "Qué hace"},
    {"key": "founded", "label": "Desde", "type": "text", "can_be_private": true, "section": "Qué hace"},
    {"key": "needs", "label": "Necesita", "type": "textarea", "can_be_private": true, "section": "Comunidad"},
    {"key": "offers", "label": "Ofrece", "type": "textarea", "can_be_private": true, "section": "Comunidad"},
    {"key": "license", "label": "Licencia", "type": "text", "public": true, "section": "Sobre esta ficha"},
    {"key": "url", "label": "Web", "type": "url", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "email", "label": "Correo", "type": "email", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "phone", "label": "Teléfono", "type": "phone", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "video", "label": "Vídeo", "type": "url", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "instagram", "label": "Instagram", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "facebook", "label": "Facebook", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "bsky", "label": "Bluesky", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "linkedin", "label": "LinkedIn", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "github", "label": "GitHub", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "mastodon", "label": "Mastodon", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "pixelfed", "label": "Pixelfed", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "telegram", "label": "Telegram", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "threads", "label": "Threads", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "tiktok", "label": "TikTok", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "whatsapp", "label": "WhatsApp", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "x", "label": "X", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "youtube", "label": "YouTube", "type": "social", "can_be_private": true, "section": "Contacto y enlaces"}
  ]'::jsonb as fields
)
insert into public.item_types (slug, label, label_plural, icon, color, sort, fields)
select 'entidad', 'Entidad', 'Entidades', '🌿', '#0f5c6e', 10, fields from common
union all
select 'persona', 'Persona', 'Personas', '🙂', '#f4a259', 20,
       '[{"key": "name_individual", "label": "Nombre de la persona", "type": "text", "public": false, "section": "Qué es"}]'::jsonb || fields
from common
on conflict (slug) do update set fields = excluded.fields;
