-- La API de Supabase (PostgREST con pg_safeupdate) rechaza con un 400
-- «UPDATE requires a WHERE clause» cualquier UPDATE sin WHERE, también
-- dentro de una función. settings tiene una sola fila (id = true).
create or replace function public.keepalive()
returns timestamptz
language sql
volatile
security definer
set search_path = ''
as $$
  update public.settings set keepalive_at = now() where id returning keepalive_at;
$$;

grant execute on function public.keepalive() to anon, authenticated;
