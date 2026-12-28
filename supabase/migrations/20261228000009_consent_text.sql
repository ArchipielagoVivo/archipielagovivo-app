-- =====================================================================
-- ARCHIPIÉLAGO VIVO · Guardar el texto exacto de cada consentimiento
--
-- El formulario envía payload.consent_texts = { clave: "texto mostrado" }.
-- Como el texto puede llevar nombres («Yo, Ana, confirmo…»), la versión
-- sola no basta para saber qué se aceptó. Se guarda en consents.consent_text
-- junto con la versión. El texto llega del navegador: solo se aceptan las
-- claves que también vienen en payload.consents, como texto plano y con
-- longitud limitada.
-- =====================================================================

alter function public.submit_item(jsonb) rename to submit_item_core;
revoke all on function public.submit_item_core(jsonb) from public, anon, authenticated;

create or replace function public.submit_item(payload jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id text;
  c record;
  txt text;
begin
  new_id := public.submit_item_core(payload);

  if jsonb_typeof(payload -> 'consent_texts') = 'object' then
    for c in select key, value from jsonb_each(payload -> 'consent_texts') loop
      if c.key ~ '^[a-z0-9_]{1,40}$'
         and jsonb_typeof(c.value) = 'string'
         and (payload -> 'consents') ? c.key then
        -- Sin caracteres de control y como mucho 2000 caracteres.
        txt := left(regexp_replace(c.value #>> '{}', '[[:cntrl:]]+', ' ', 'g'), 2000);
        update public.consents
           set consent_text = btrim(txt)
         where item_id = new_id and purpose = c.key and consent_text is null;
      end if;
    end loop;
  end if;

  return new_id;
end;
$$;

revoke all on function public.submit_item(jsonb) from public;
grant execute on function public.submit_item(jsonb) to anon, authenticated;
