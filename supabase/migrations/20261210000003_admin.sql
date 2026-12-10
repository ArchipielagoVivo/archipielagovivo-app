-- =====================================================================
-- ARCHIPIÉLAGO VIVO · FUNCIONES DEL PANEL DE ADMINISTRACIÓN
-- =====================================================================

-- Lista del equipo con su correo (auth.users no es legible desde el cliente).
create or replace function public.list_staff()
returns table (user_id uuid, email text, role text, name text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.user_id, u.email::text, s.role, s.name, s.created_at
  from public.staff s
  join auth.users u on u.id = s.user_id
  where public.is_staff()
  order by s.role, u.email;
$$;

-- Da acceso a alguien que ya ha entrado una vez al panel con su correo.
create or replace function public.add_staff_by_email(p_email text, p_role text default 'verifier')
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid;
begin
  if not public.is_admin() then
    raise exception 'Solo administración puede añadir personas al equipo' using errcode = '42501';
  end if;
  if p_role not in ('admin', 'verifier') then
    raise exception 'Rol no válido' using errcode = '22023';
  end if;
  select id into uid from auth.users where lower(email) = lower(trim(p_email));
  if uid is null then
    raise exception 'Esa persona aún no ha entrado nunca al panel. Pídele que entre una vez con su correo y vuelve a intentarlo.' using errcode = 'P0002';
  end if;
  insert into public.staff (user_id, role) values (uid, p_role)
  on conflict (user_id) do update set role = excluded.role;
  return uid;
end;
$$;

-- Primer acceso: si todavía no hay nadie en el equipo, la primera
-- persona que lo pida pasa a ser admin. Después deja de funcionar.
create or replace function public.claim_first_admin()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  if exists (select 1 from public.staff) then
    return false;
  end if;
  insert into public.staff (user_id, role) values (auth.uid(), 'admin');
  return true;
end;
$$;

-- Resumen para la portada del panel.
create or replace function public.admin_counts()
returns table (pending bigint, verified bigint, hidden bigint, rejected bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    count(*) filter (where verification_status = 'pending' and status = 'active'),
    count(*) filter (where verification_status = 'verified' and status = 'active'),
    count(*) filter (where status <> 'active'),
    count(*) filter (where verification_status = 'rejected')
  from public.items
  where public.is_staff();
$$;

revoke all on function public.list_staff() from public, anon;
revoke all on function public.add_staff_by_email(text, text) from public, anon;
revoke all on function public.claim_first_admin() from public, anon;
revoke all on function public.admin_counts() from public, anon;
grant execute on function public.list_staff() to authenticated;
grant execute on function public.add_staff_by_email(text, text) to authenticated;
grant execute on function public.claim_first_admin() to authenticated;
grant execute on function public.admin_counts() to authenticated;
