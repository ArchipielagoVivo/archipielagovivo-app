-- Tipos de Archipiélago Vivo: personas y entidades (colectivos, proyectos, asociaciones…).
-- Mismos campos y opciones que la hoja «data» y el Google Form anteriores, para migrar sin pérdidas.
-- "submit": false → el campo no se pregunta en el formulario público (lo rellena el equipo).

with common as (
  select '[
    {"key": "format", "label": "Formato", "type": "select", "can_be_private": true, "section": "Qué es", "options": ["Archivo", "Asociación", "Biblioteca", "Centro de investigación", "Centro educativo", "Colectivo", "Cooperativa", "Empresa", "Espacio cultural", "Espacio natural", "Evento", "Festival", "Fundación", "Iniciativa", "Institución pública", "Lugar", "Medio de comunicación", "Museo", "Programa", "Proyecto", "Red"]},
    {"key": "category", "label": "Categoría", "type": "multiselect", "can_be_private": true, "section": "Qué es", "options": ["Agricultura", "Arquitectura", "Arte", "Artesanía", "Audiovisual", "Biodiversidad", "Ciencia", "Comunicación", "Cultura", "Defensa del territorio", "Deporte", "Derechos sociales", "Diseño", "Educación", "Gastronomía", "Historia", "Innovación", "Literatura", "Mar", "Medioambiente", "Memoria", "Música", "Paisaje", "Participación ciudadana", "Patrimonio", "Sostenibilidad", "Tecnología", "Turismo responsable", "Urbanismo", "Vivienda"]},
    {"key": "tags", "label": "Etiquetas", "type": "text", "can_be_private": true, "section": "Qué es"},
    {"key": "description", "label": "Descripción", "type": "textarea", "can_be_private": true, "section": "Qué es"},
    {"key": "mission", "label": "Propósito", "type": "textarea", "can_be_private": true, "section": "Qué es"},
    {"key": "activity", "label": "Actividad", "type": "multiselect", "can_be_private": true, "section": "Qué hace", "options": ["Acompañamiento", "Activismo", "Agricultura", "Artesanía", "Comercialización", "Comunicación", "Conservación", "Creación artística", "Cuidados", "Diseño", "Divulgación", "Documentación", "Edición", "Educación", "Exposición", "Formación", "Ganadería", "Gestión comunitaria", "Innovación", "Investigación", "Organización de eventos", "Pesca", "Producción", "Programación cultural", "Publicación", "Residencias", "Restauración", "Servicios", "Voluntariado"]},
    {"key": "audience", "label": "Público", "type": "multiselect", "can_be_private": true, "section": "Qué hace", "options": ["Administraciones públicas", "Artistas", "Colectivos vecinales", "Comunidad educativa", "Empresas", "Familias", "Infancia", "Investigadores", "Juventud", "Personas adultas", "Personas mayores", "Profesionales", "Público general", "Turistas"]},
    {"key": "territory", "label": "Territorio", "type": "select", "can_be_private": true, "section": "Qué hace", "options": ["1 - Barrio", "2 - Municipio", "3 - Comarca", "4 - Isla", "5 - Varias islas", "6 - Canarias", "7 - Macaronesia", "8 - España", "9 - Internacional"]},
    {"key": "founded", "label": "Desde", "type": "text", "can_be_private": true, "section": "Qué hace"},
    {"key": "needs", "label": "Necesita", "type": "multiselect", "can_be_private": true, "section": "Comunidad", "section_intro": "Esta parte sirve para que las personas y entidades del mapa puedan ayudarse. En «Necesita», marca lo que te vendría bien recibir; en «Ofrece», lo que puedes compartir con el resto. Se verá en tu ficha del mapa, salvo que lo marques como privado en el último paso. No te compromete a nada y puedes dejarlo en blanco.", "options": ["Asesoramiento técnico", "Colaboración artística", "Colaboración técnica", "Desarrollo web", "Difusión", "Diseño gráfico", "Documentación", "Donaciones", "Espacios", "Financiación", "Fotografía", "Investigación", "Materiales", "Mentoría", "Participación", "Patrocinios", "Socios", "Traducción", "Vídeo", "Voluntariado"]},
    {"key": "offers", "label": "Ofrece", "type": "multiselect", "can_be_private": true, "section": "Comunidad", "options": ["Archivo", "Asesoramiento", "Charlas", "Conciertos", "Consultoría", "Espacios", "Exposiciones", "Formación", "Intercambio de semillas", "Investigación", "Material documental", "Publicaciones", "Recursos educativos", "Red de contactos", "Residencias", "Talleres", "Visitas", "Voluntariado"]},
    {"key": "license", "label": "Licencia", "type": "text", "public": true, "section": "Sobre esta ficha", "submit": false},
    {"key": "url", "label": "Web", "type": "url", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "email", "label": "Correo", "type": "email", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "phone", "label": "Teléfono", "type": "phone", "can_be_private": true, "section": "Contacto y enlaces"},
    {"key": "video", "label": "Videopresentación", "type": "url", "can_be_private": true, "section": "Contacto y enlaces", "help": "Pega el enlace a un vídeo corto donde te presentes o presentes tu proyecto. Mejor si dura hasta 2 minutos; como máximo, 5. Lo pondremos en Archipiélago Vivo TV. Si no tienes, déjalo en blanco.", "help_link": "https://tv.archipielagovivo.org", "help_link_label": "Ver Archipiélago Vivo TV"},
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
