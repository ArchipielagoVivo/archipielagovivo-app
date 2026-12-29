-- Fichas de oficio: el mensaje que se copia con el enlace, para pegarlo en una
-- red. Se cambia en el panel, junto al correo tipo. Huecos: {name}, {link},
-- {until} (último día que vale) y {notes} (las observaciones, si las hay).
alter table public.settings add column team_share_text text;
update public.settings set team_share_text = $msg$Hola: les escribimos de Archipiélago Vivo, un mapa colaborativo de las personas, los colectivos y los proyectos que cuidan, transforman y sostienen Canarias.

Hemos preparado de oficio una ficha de «{name}» con información que ya era pública, porque este mapa no podría funcionar sin ustedes. Aquí pueden verla, completarla y aceptarla o, si prefieren no estar, pedir que la eliminemos:

{link}

{notes}

El enlace es solo para ustedes y vale hasta el {until}. Si caduca, pídannos otro.

Además, tenemos una agenda común para anunciar sus actividades, cuando la ficha sea suya y esté verificada: https://archipielagovivo.org/agenda.html

Y acabamos de abrir una comunidad en Telegram: https://t.me/archipielagovivo$msg$ where id;
