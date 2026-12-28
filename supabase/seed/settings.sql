-- Ajustes de difusión de Archipiélago Vivo (ejecutar tras las migraciones).
update public.settings set
  public_map_url          = 'https://archipielagovivo.github.io/archipielagovivo-app/map/',
  social_timezone         = 'Atlantic/Canary',
  social_post_hour        = 10,
  newsletter_interval_days = 14,
  whatsapp_invite_url     = 'https://chat.whatsapp.com/HhhMOfygVpe51BZMyk6mzS',
  social_welcome_template = E'🌱 Damos la bienvenida a {name} a Archipiélago Vivo{place_suffix}.\n\n{mission}\n\nConoce su ficha en el mapa: {map_url}';
-- newsletter_list_ids: añadir el id de la lista de Brevo del correo quincenal.
