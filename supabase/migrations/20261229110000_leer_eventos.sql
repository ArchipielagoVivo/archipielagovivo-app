-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Leer un enlace o un cartel desde el panel
-- =====================================================================
-- Cuántas lecturas ha hecho cada persona del equipo en la última hora, para
-- que la función event-draft no sirva para pedir páginas sin medida ni agote
-- el plan gratuito. No se guarda qué se leyó.

create table public.event_drafts (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index event_drafts_user_idx on public.event_drafts (user_id, created_at);
alter table public.event_drafts enable row level security;
revoke all on public.event_drafts from anon, authenticated;
grant all on public.event_drafts to service_role;

create function public.claim_event_draft(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('event-draft' || p_user));
  delete from public.event_drafts where created_at < now() - interval '1 hour';
  if (select count(*) from public.event_drafts where user_id = p_user) >= 60 then return false; end if;
  insert into public.event_drafts (user_id) values (p_user);
  return true;
end;
$$;
revoke all on function public.claim_event_draft(uuid) from public, anon, authenticated;
grant execute on function public.claim_event_draft(uuid) to service_role;
