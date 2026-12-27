-- ============================================================================
-- Simultaneous Project Tracker — public demo book
-- * books.is_public  → readable by every signed-in account (view-only unless owner/editor)
-- * books.is_demo    → the book returned by get_public_demo() for anonymous visitors
-- * get_public_demo() → read-only lookup for the sign-in page "Open public demo" button
-- Safe to run again (idempotent).
-- ============================================================================

alter table public.books add column if not exists is_public boolean not null default false;
alter table public.books add column if not exists is_demo boolean not null default false;

-- Every signed-in account can read public books (their role is resolved as viewer
-- unless they are the owner or an explicit editor member).
drop policy if exists "public books are readable" on public.books;
create policy "public books are readable" on public.books
  for select to anon, authenticated
  using (is_public = true);

-- Read-only demo lookup for visitors who are not signed in. SECURITY DEFINER bypasses
-- RLS but only ever returns the public demo book (never private books or user lists).
create or replace function public.get_public_demo()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', b.id,
    'name', b.name,
    'state', b.state,
    'version', b.version,
    'created_at', b.created_at,
    'updated_at', b.updated_at,
    'owner', jsonb_build_object(
      'username', p.username,
      'display_name', p.display_name,
      'email', p.email
    )
  )
  from public.books b
  join public.profiles p on p.id = b.owner_id
  where b.is_public = true and b.is_demo = true
  order by b.updated_at desc
  limit 1;
$$;

revoke all on function public.get_public_demo() from public;
grant execute on function public.get_public_demo() to anon, authenticated;

notify pgrst, 'reload schema';
