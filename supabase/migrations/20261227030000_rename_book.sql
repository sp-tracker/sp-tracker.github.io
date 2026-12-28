-- ============================================================================
-- Simultaneous Project Tracker — rename a book
-- Owner and editors may rename a book. Bumps the optimistic version so open
-- clients refresh the new title. Safe to run again (idempotent).
-- ============================================================================

create or replace function public.rename_book(p_book_id uuid, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_role text;
  v_username text;
  v_version integer;
  v_updated_at timestamptz;
  v_updated_by uuid;
  v_updated_by_username text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  v_role := public.book_role(p_book_id);
  if v_role is null or v_role not in ('owner', 'editor') then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  if char_length(v_name) < 1 or char_length(v_name) > 60 then
    raise exception 'invalid_name' using errcode = 'P0001';
  end if;

  select p.username into v_username from public.profiles p where p.id = v_uid;

  update public.books b
     set name = v_name,
         version = b.version + 1,
         updated_at = now(),
         updated_by = v_uid,
         updated_by_username = v_username
   where b.id = p_book_id
   returning b.version, b.updated_at, b.updated_by, b.updated_by_username
    into v_version, v_updated_at, v_updated_by, v_updated_by_username;

  if not found then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'version', v_version,
    'updated_at', v_updated_at,
    'updated_by', v_updated_by,
    'updated_by_username', v_updated_by_username
  );
end;
$$;

revoke all on function public.rename_book(uuid, text) from public, anon;
grant execute on function public.rename_book(uuid, text) to authenticated;

notify pgrst, 'reload schema';
