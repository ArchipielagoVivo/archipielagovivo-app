-- =====================================================================
-- ARCHIPIÉLAGO VIVO · TAREAS DE MANTENIMIENTO (renovación de claves)
--
-- Cada fila es una acción periódica con fecha límite. La Edge Function
-- `maintenance` avisa por correo 30, 15 y 7 días antes y, desde entonces,
-- cada día hasta que alguien la marca como hecha con el enlace del correo.
-- Al marcarla, la fecha avanza al siguiente ciclo y el enlace cambia.
-- =====================================================================

create table if not exists public.maintenance_tasks (
  key            text primary key,
  label          text not null,
  instructions   text,
  due_date       date not null,
  renew_months   int  not null default 12 check (renew_months between 1 and 60),
  last_done_at   timestamptz,
  last_notified  date,            -- último aviso enviado (uno al día como mucho)
  notified_marks int[] not null default '{}',   -- umbrales 30/15/7 ya avisados en este ciclo
  done_token     uuid not null default gen_random_uuid(),
  updated_at     timestamptz not null default now()
);

alter table public.maintenance_tasks enable row level security;

create policy maintenance_admin on public.maintenance_tasks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.maintenance_tasks to authenticated;
grant all on public.maintenance_tasks to service_role;

insert into public.maintenance_tasks (key, label, instructions, due_date, renew_months) values
  ('supabase_token',
   'Renovar el token de acceso de Supabase',
   'supabase.com → Account → Access Tokens: crear un token nuevo (mismo proyecto y permisos) y pegarlo en GitHub → Settings → Secrets and variables → Actions → SUPABASE_ACCESS_TOKEN. Borrar el antiguo.',
   date '2027-12-28', 12),
  ('brevo_key',
   'Renovar la clave API de Brevo',
   'Brevo → SMTP & API → API Keys: crear una clave nueva (emails transaccionales y campañas) y pegarla en GitHub → Settings → Secrets and variables → Actions → BREVO_API_KEY. Después lanzar Actions → Desplegar Supabase para que la usen las funciones. Borrar la antigua.',
   date '2027-12-28', 12)
on conflict (key) do nothing;
