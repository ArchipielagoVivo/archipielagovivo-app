-- =====================================================================
-- ARCHIPIÉLAGO VIVO · PERMISOS EXPLÍCITOS DE LA API
--
-- Supabase ya no expone automáticamente las tablas nuevas a la API
-- (anon / authenticated / service_role): hay que concederlo con GRANT.
-- Lo que cada rol puede ver o cambiar de verdad lo siguen decidiendo
-- las políticas RLS de las migraciones anteriores; aquí solo se abre
-- la puerta para que esas políticas se apliquen.
-- =====================================================================

-- Lectura pública (las políticas *_public_read filtran lo que se ve).
grant select on public.item_types, public.locations, public.item_media
  to anon, authenticated;

-- Equipo con sesión iniciada (las políticas *_staff / *_admin_write
-- limitan a quien está en public.staff).
grant select, insert, update, delete on
  public.items, public.item_types, public.locations, public.item_media,
  public.consents, public.gdpr_requests, public.announcements,
  public.staff, public.posts
  to authenticated;
grant select, update on public.settings to authenticated;

-- La clave anon solo lee las columnas no sensibles de settings
-- (ya concedido en 0004; se repite por si se aplica en otro orden).
grant select (id, show_unverified, consent_version, public_map_url)
  on public.settings to anon;

grant usage, select on all sequences in schema public to authenticated;

-- Funciones Edge (clave de servicio).
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Funciones auxiliares que usan las políticas y la vista pública.
grant execute on function public.is_staff(), public.is_admin()
  to anon, authenticated;
grant execute on function public.normalize_key(text), public.social_handle(text, text),
  public.public_data(text, jsonb, text[])
  to anon, authenticated;
