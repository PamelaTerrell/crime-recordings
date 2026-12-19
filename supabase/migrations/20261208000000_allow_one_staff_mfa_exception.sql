begin;

-- No row is installed by this migration. Only a database operator may enable or revoke it.
create table private.staff_mfa_exception (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade,
  enabled boolean not null default false
);

alter table private.staff_mfa_exception enable row level security;
revoke all on private.staff_mfa_exception from public, anon, authenticated, service_role;

create function private.has_staff_assurance()
returns boolean language sql stable security definer set search_path = ''
as $$
  select case (select auth.jwt()->>'aal')
    when 'aal2' then true
    when 'aal1' then (select auth.role()) = 'authenticated'
      and private.current_app_role() = 'admin'::public.app_role
      and exists (
        select 1 from private.staff_mfa_exception e
        where e.enabled and e.user_id = (select auth.uid())
      )
      and exists (
        select 1 from auth.sessions s
        where s.user_id = (select auth.uid())
          and s.id::text = (select auth.jwt()->>'session_id')
          and (s.not_after is null or s.not_after > now())
      )
    else false
  end is true;
$$;

revoke execute on function private.has_staff_assurance() from public, anon, authenticated, service_role;

create function public.current_staff_has_privileged_assurance()
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.has_staff_assurance();
$$;

revoke execute on function public.current_staff_has_privileged_assurance() from public, anon, authenticated, service_role;
grant execute on function public.current_staff_has_privileged_assurance() to authenticated;

create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.has_staff_assurance()
     and private.current_app_role() = 'admin'::public.app_role;
$$;

create or replace function private.is_editor_or_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.has_staff_assurance()
     and private.current_app_role() in ('editor'::public.app_role, 'admin'::public.app_role);
$$;

create or replace function private.is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.has_staff_assurance()
     and private.current_app_role() in (
       'researcher'::public.app_role, 'editor'::public.app_role, 'admin'::public.app_role
     );
$$;

commit;
