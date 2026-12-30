-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Tarea «bienvenidas» (cada 5 minutos)
--
-- La tarea de pg_cron que publica las bienvenidas aprobadas no llegó a
-- crearse: el error quedaba oculto como aviso. Se crea otra vez, con los
-- permisos sobre el esquema cron que sí tiene la tarea de la agenda, y ahora
-- un fallo para el despliegue en vez de quedar oculto.
--
-- Antes, para que no salgan varias de golpe: las bienvenidas aprobadas que
-- se han quedado atrás se vuelven a repartir, una al día a la hora de
-- Ajustes. La más antigua sale ya; las demás, desde mañana.
-- =====================================================================

with queue as (
  select a.id,
         row_number() over (order by a.scheduled_for, a.created_at, a.id) - 1 as n
    from public.announcements a
   where a.channel = 'social' and a.status = 'approved' and a.published_at is null
)
update public.announcements a
   set scheduled_for = case when q.n = 0 then least(a.scheduled_for, now())
                            else public.next_social_slot() + make_interval(days => (q.n - 1)::int) end
  from queue q
 where q.id = a.id
   and exists (select 1 from public.announcements o
                where o.channel = 'social' and o.status = 'approved' and o.published_at is null
                  and o.scheduled_for <= now());

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'bienvenidas') then
    perform cron.unschedule('bienvenidas');
  end if;
  perform cron.schedule('bienvenidas', '*/5 * * * *', 'select public.call_social()');
end;
$$;
