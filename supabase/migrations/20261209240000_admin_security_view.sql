-- The admin's security view: who holds Rapid Rise's keys, and whether each has two-step
-- (9 December 2026).
--
-- From the founder's list for running the business from the admin. Admin rights already
-- require a two-step session (20261014100000: app.session_mfa_verified, aal2), so every change
-- Rapid Rise makes is made by a two-step account; what the founder could not see was WHO has an
-- admin account, whether each has a second factor set up (an admin without one cannot act, and
-- is worth knowing about), and when each last signed in. Two-step factors and sign-in times
-- live in auth.mfa_factors and auth.users, which no signed-in role reads, so this is SECURITY
-- DEFINER and answers Rapid Rise alone (refused outright for anyone else). Written in plpgsql so
-- the body is not checked at create time on databases without Supabase's auth.mfa_factors.

create or replace function public.admin_security_people()
returns table (
  user_id       uuid,
  name          text,
  email         text,
  is_test       boolean,
  active        boolean,
  two_step      boolean,
  last_sign_in  timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  -- Supabase's own table; where it is missing or closed to this function's owner, two-step reads
  -- as unknown (null) rather than failing the whole page.
  v_mfa boolean := to_regclass('auth.mfa_factors') is not null
                   and has_table_privilege('auth.mfa_factors', 'select');
begin
  if not app.is_rr_admin() then raise exception 'Rapid Rise only.' using errcode = '42501'; end if;
  if v_mfa then
    return query execute
      'select u.id, u.name::text, au.email::text, u.is_test, u.active,
              exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status::text = ''verified''),
              au.last_sign_in_at
         from public.users u
         left join auth.users au on au.id = u.id
        where u.role = ''rr_admin'' and u.deleted_at is null
        order by u.is_test, u.name';
  else
    return query
    select u.id, u.name::text, au.email::text, u.is_test, u.active, null::boolean, au.last_sign_in_at
      from public.users u
      left join auth.users au on au.id = u.id
     where u.role = 'rr_admin' and u.deleted_at is null
     order by u.is_test, u.name;
  end if;
end $$;
revoke execute on function public.admin_security_people() from public, anon;
grant execute on function public.admin_security_people() to authenticated;
comment on function public.admin_security_people() is
  'Rapid Rise only: every Rapid Rise account, whether it has a verified second factor, and its '
  'last sign-in (20261209240000).';
