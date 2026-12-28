-- ARCHIPIÉLAGO VIVO · ¿El panel ya tiene equipo?
-- El panel lo usa para mostrar o no «Ser la primera persona administradora».
-- Contar filas de staff desde el navegador no sirve: las políticas RLS se las
-- ocultan a quien aún no es del equipo y el recuento siempre daba 0.
create or replace function public.staff_is_empty()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.staff);
$$;

revoke all on function public.staff_is_empty() from public, anon;
grant execute on function public.staff_is_empty() to authenticated;
