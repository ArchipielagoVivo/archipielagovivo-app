-- =====================================================================
-- ARCHIPIÉLAGO VIVO · ENCUESTA DEL ALTA Y DE LA MODIFICACIÓN DE LA FICHA
-- =====================================================================
-- Al terminar de inscribirse o de cambiar la ficha: ¿ha sido fácil?, de 1 a 5,
-- y un comentario opcional. No se guarda ni quién contesta, ni su ficha, ni el
-- día: solo el mes, para que no se pueda cruzar con la fecha de las altas.
-- La lee solo el equipo, en el panel.

create table public.form_feedback (
  id      bigint generated always as identity primary key,
  kind    text not null check (kind in ('signup', 'edit')),
  ease    smallint not null check (ease between 1 and 5),   -- 1 muy difícil, 5 muy fácil
  comment text check (length(comment) <= 1000),
  month   date not null default date_trunc('month', now() at time zone 'Atlantic/Canary')::date
);
create index form_feedback_month_idx on public.form_feedback (month);
alter table public.form_feedback enable row level security;

revoke all on public.form_feedback from anon, authenticated;
grant select, delete on public.form_feedback to authenticated;
grant all on public.form_feedback to service_role;
create policy form_feedback_staff_read on public.form_feedback
  for select to authenticated using (public.is_staff());
create policy form_feedback_admin_delete on public.form_feedback
  for delete to authenticated using (public.is_admin());

-- La llama cualquiera, sin sesión. El tope mensual evita que la llenen.
create function public.submit_form_feedback(p_kind text, p_ease int, p_comment text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_kind is null or p_kind not in ('signup', 'edit') or p_ease is null or p_ease not between 1 and 5 then
    raise exception 'Respuesta no válida' using errcode = '22023';
  end if;
  if (select count(*) from public.form_feedback
       where month = date_trunc('month', now() at time zone 'Atlantic/Canary')::date) >= 1000 then
    raise exception 'Este mes ya no se admiten más respuestas' using errcode = 'P0001';
  end if;
  insert into public.form_feedback (kind, ease, comment)
  values (p_kind, p_ease, left(public.clean_note(p_comment), 1000));
end;
$$;
revoke all on function public.submit_form_feedback(text, int, text) from public;
grant execute on function public.submit_form_feedback(text, int, text) to anon, authenticated, service_role;
