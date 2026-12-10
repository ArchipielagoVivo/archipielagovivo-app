-- =====================================================================
-- ARCHIPIÉLAGO VIVO · BLOG
-- =====================================================================
-- Entradas escritas desde el panel (pestaña Blog). El cuerpo va en
-- Markdown sencillo. La web pública solo ve las entradas publicadas
-- cuya fecha de publicación ya ha llegado (permite programarlas).
--
-- Imágenes en el bucket público blog-images:
--   <post_id>/<nombre>.<ext>

create table public.posts (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title         text not null check (length(trim(title)) > 0),
  summary       text,
  body          text not null default '',
  cover_img     text,           -- URL absoluta o ruta dentro de blog-images
  cover_alt     text,
  author_name   text,
  tags          text[] not null default '{}',
  status        text not null default 'draft' check (status in ('draft', 'published')),
  published_at  timestamptz,
  created_by    uuid references auth.users (id) on delete set null default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index posts_published_idx on public.posts (published_at desc) where status = 'published';

create trigger posts_touch_updated_at
before update on public.posts
for each row execute function public.touch_updated_at();

-- Al publicar sin fecha, se pone la de ahora.
create or replace function public.posts_set_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end;
$$;

create trigger posts_published_at
before insert or update on public.posts
for each row execute function public.posts_set_published_at();

alter table public.posts enable row level security;

-- Público: solo lo publicado y con fecha ya cumplida.
create policy posts_public_read on public.posts
  for select to anon, authenticated
  using (status = 'published' and published_at <= now());

-- Equipo: todo.
create policy posts_staff on public.posts
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

grant select on public.posts to anon;
grant select, insert, update, delete on public.posts to authenticated;


-- ---------------------------------------------------------------------
-- Imágenes del blog
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blog-images', 'blog-images', true, 5242880,
        array['image/webp', 'image/jpeg', 'image/png', 'image/gif'])
on conflict (id) do nothing;

create policy blog_images_staff_all on storage.objects
  for all to authenticated
  using (bucket_id = 'blog-images' and public.is_staff())
  with check (bucket_id = 'blog-images' and public.is_staff());
