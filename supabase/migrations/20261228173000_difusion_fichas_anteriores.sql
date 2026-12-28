-- Las fichas que ya estaban verificadas antes de existir la difusión (las
-- importadas de la hoja) nunca pasaron por el aviso «al verificar», así que
-- no tienen bienvenida ni entran en el correo. Se preparan una vez:
--   · correo: entran en el próximo borrador de Brevo (que no se envía solo);
--   · redes y WhatsApp: borradores «Por revisar» en Difusión, uno por día a
--     la hora de publicación, por orden de verificación. Nada sale sin que
--     alguien lo apruebe en el panel.
-- Solo fichas activas, verificadas, con permiso de publicación vigente y
-- sin ningún anuncio previo.

with pending as (
  select i.id, i as it,
         row_number() over (order by i.verified_at nulls last, i.created_at, i.id) - 1 as n
    from public.items i
   where i.status = 'active'
     and i.verification_status = 'verified'
     and exists (select 1 from public.consents c
                  where c.item_id = i.id and c.purpose = 'publication' and c.status = 'granted')
     and not exists (select 1 from public.announcements a where a.item_id = i.id)
),
nl as (
  insert into public.announcements (item_id, channel, status, body)
  select id, 'newsletter', 'approved', null from pending
  on conflict (item_id, channel) do nothing
),
so as (
  insert into public.announcements (item_id, channel, status, scheduled_for, body)
  select p.id, 'social', 'draft', public.next_social_slot() + make_interval(days => p.n::int),
         public.build_welcome_text(p.it)
    from pending p
  on conflict (item_id, channel) do nothing
)
insert into public.announcements (item_id, channel, status, body)
select p.id, 'whatsapp', 'draft', public.build_welcome_text(p.it)
  from pending p
on conflict (item_id, channel) do nothing;
