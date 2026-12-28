-- Aviso de renovación de la clave de Pixelfed (dura 365 días).
insert into public.maintenance_tasks (key, label, instructions, due_date, renew_months) values
  ('pixelfed_token',
   'Renovar la clave de Pixelfed',
   E'El servidor no permite claves personales: se renueva con la aplicación OAuth del proyecto. Guía paso a paso: https://github.com/ArchipielagoVivo/archipielagovivo-app/blob/main/docs/renovar-pixelfed.md\n'
   || E'1. Abrir https://SERVIDOR/oauth/authorize?client_id=CLIENT_ID&redirect_uri=http://localhost/codigo&response_type=code&scope=write y aceptar.\n'
   || E'2. Copiar el código que aparece tras «code=» en la barra de direcciones.\n'
   || E'3. Canjearlo en https://SERVIDOR/oauth/token desde PowerShell (el comando está en la guía).\n'
   || E'4. Pegar la clave en GitHub → Settings → Secrets and variables → Actions → PIXELFED_TOKEN y lanzar Actions → Desplegar Supabase.',
   date '2027-12-28', 12)
on conflict (key) do nothing;
