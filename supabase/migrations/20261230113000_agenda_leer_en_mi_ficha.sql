-- =====================================================================
-- ARCHIPIÉLAGO VIVO · AGENDA · Leer un enlace o un cartel en «Mi ficha»
-- =====================================================================
-- Hasta ahora solo lo hacía el equipo, desde el panel. También podrán las
-- entidades que publican en la agenda, con menos lecturas: el plan gratuito
-- que lee los carteles es uno para toda la web.

alter table public.event_drafts add column team boolean not null default true;

-- 'team' lleva la agenda; 'entity' lleva una ficha que puede anunciar; null, ninguna.
create function public.event_draft_role(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when exists (select 1 from public.staff where user_id = p_user and role in ('admin', 'verifier', 'agenda')) then 'team'
    when exists (select 1 from auth.users u join public.items i on lower(btrim(i.contributor_email)) = lower(btrim(u.email))
                  where u.id = p_user and u.email_confirmed_at is not null and public.activity_block(i) is null) then 'entity'
  end;
$$;

-- Aparta una lectura: 'ok', 'none' (no puede), 'limit' (la persona ya hizo las
-- suyas) o 'full' (entre todas las entidades ya se hicieron las del día).
drop function public.claim_event_draft(uuid);
create function public.claim_event_draft(p_user uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare who text := public.event_draft_role(p_user);
begin
  if who is null then return 'none'; end if;
  perform pg_advisory_xact_lock(hashtext('event-draft'));
  delete from public.event_drafts where created_at < now() - interval '1 day';
  if who = 'team' then
    if (select count(*) from public.event_drafts where user_id = p_user and created_at > now() - interval '1 hour') >= 60 then return 'limit'; end if;
  else
    if (select count(*) from public.event_drafts where user_id = p_user) >= 15 then return 'limit'; end if;
    if (select count(*) from public.event_drafts where not team) >= 200 then return 'full'; end if;
  end if;
  insert into public.event_drafts (user_id, team) values (p_user, who = 'team');
  return 'ok';
end;
$$;

revoke all on function public.event_draft_role(uuid), public.claim_event_draft(uuid) from public, anon, authenticated;
grant execute on function public.event_draft_role(uuid), public.claim_event_draft(uuid) to service_role;
