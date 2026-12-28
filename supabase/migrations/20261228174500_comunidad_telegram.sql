-- La comunidad pasa de WhatsApp a una Comunidad de Telegram: un canal
-- público para avisos y bienvenidas (lo publica el bot) y varios grupos; se
-- invita al grupo de bienvenida, desde el que se llega a los demás. Los enlaces se
-- ponen en el panel → Ajustes. Como el resto de campos de difusión, no son
-- legibles por anon (la migración 0004 solo le da columnas generales).
alter table public.settings
  add column if not exists telegram_channel_url text,
  add column if not exists telegram_group_url   text;

-- El permiso de WhatsApp no vale para Telegram: quien lo dio no pasa a
-- Telegram sin pedirlo. Esos permisos se conservan tal cual.

update public.settings
   set telegram_channel_url = 'https://t.me/archipielagovivo'
 where id and telegram_channel_url is null;
