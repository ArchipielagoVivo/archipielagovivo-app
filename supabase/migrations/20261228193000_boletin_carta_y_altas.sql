-- Boletín por correo: carta de apertura editable y altas sin ficha.

-- ---------------------------------------------------------------------
-- Carta
-- ---------------------------------------------------------------------
-- Se escribe en el panel → Ajustes y encabeza un solo boletín: al usarse se
-- apunta en qué campaña salió (newsletter_intro_campaign_id) y no se repite en
-- las siguientes. Si se cambia el texto, vuelve a estar disponible.
-- Como el resto de campos de difusión, anon no puede leerlos.

alter table public.settings
  add column if not exists newsletter_intro             text,
  add column if not exists newsletter_intro_subject     text,
  add column if not exists newsletter_intro_campaign_id bigint;

create or replace function public.settings_intro_changed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.newsletter_intro is distinct from old.newsletter_intro
     or new.newsletter_intro_subject is distinct from old.newsletter_intro_subject then
    new.newsletter_intro_campaign_id := null;
  end if;
  return new;
end;
$$;

drop trigger if exists settings_intro_changed on public.settings;
create trigger settings_intro_changed
  before update on public.settings
  for each row execute function public.settings_intro_changed();

-- Propuesta para el primer boletín; se cambia en el panel.
update public.settings
   set newsletter_intro_subject = 'Archipiélago Vivo: nuestro primer correo',
       newsletter_intro = $carta$Hola:

Les escribimos desde Archipiélago Vivo, un mapa abierto que conecta y da visibilidad a personas, colectivos e iniciativas que cuidan, construyen, defienden y transforman Canarias.

Este es nuestro primer correo y llega tarde. Hemos tardado mucho más de lo que queríamos en empezar a escribirles, y les pedimos disculpas.

Gracias por seguirnos, y por la paciencia. A partir de ahora les escribiremos cada dos semanas para presentarles a quienes se van sumando.

## ¿Ya conocen toda la web?

- [El mapa]({map_url}): quién hace qué en cada isla, qué necesita y qué ofrece.
- [La inscripción]({form_url}): para sumar su proyecto, su colectivo o su ficha personal.
- [Archipiélago Vivo TV](https://tv.archipielagovivo.org/): vídeos de la gente y los proyectos del mapa.
- [El canal de Telegram](https://t.me/archipielagovivo): las novedades al momento.

## ¿Les gusta este correo?

Si creen que le puede interesar a alguien, [pásenle este enlace para apuntarse]({signup_url}). Y si echan algo en falta, respondan a este correo y cuéntennos.

Un abrazo,
Archipiélago Vivo$carta$
 where id and newsletter_intro is null;


-- ---------------------------------------------------------------------
-- Altas al boletín sin tener ficha
-- ---------------------------------------------------------------------
-- La página boletin/ llama a la función `newsletter`: manda un correo con un
-- enlace y solo al confirmarlo pasa la dirección a la lista de Brevo. Aquí
-- queda la constancia del permiso. Solo accede la clave de servicio.

create table if not exists public.newsletter_signups (
  email         text primary key check (email = lower(email) and length(email) <= 254),
  token         uuid not null unique default gen_random_uuid(),
  consent_text  text not null,
  requested_at  timestamptz not null default now(),
  confirmed_at  timestamptz,
  synced_at     timestamptz          -- cuándo se añadió a la lista de Brevo
);

create index if not exists newsletter_signups_requested_idx
  on public.newsletter_signups (requested_at);

alter table public.newsletter_signups enable row level security;
revoke all on public.newsletter_signups from anon, authenticated;
grant all on public.newsletter_signups to service_role;
