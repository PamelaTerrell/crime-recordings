begin;

-- Keep user-owned and public policies intact. Gate the existing staff-only branches.
create or replace function private.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select auth.jwt()->>'aal') = 'aal2'
     and private.current_app_role() = 'admin'::public.app_role;
$$;

create or replace function private.is_editor_or_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select auth.jwt()->>'aal') = 'aal2'
     and private.current_app_role() in ('editor'::public.app_role, 'admin'::public.app_role);
$$;

create or replace function private.is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select auth.jwt()->>'aal') = 'aal2'
     and private.current_app_role() in (
       'researcher'::public.app_role, 'editor'::public.app_role, 'admin'::public.app_role
     );
$$;

alter policy "Admins can delete cases" on public.cases
  using ((select private.is_admin()));

alter policy "Admins and editors can delete case documents" on public.case_documents
  using ((select private.is_editor_or_admin()));
alter policy "Admins and editors can insert case documents" on public.case_documents
  with check ((select private.is_editor_or_admin()));
alter policy "Admins and editors can read case documents" on public.case_documents
  using ((select private.is_editor_or_admin()));
alter policy "Admins and editors can update case documents" on public.case_documents
  using ((select private.is_editor_or_admin()))
  with check ((select private.is_editor_or_admin()));

alter policy "Editors can manage case images" on public.case_images
  using ((select private.is_editor_or_admin()))
  with check ((select private.is_editor_or_admin()));

alter policy "Administrators manage unsolved cases" on public.unsolved_cases
  using ((select private.is_admin()))
  with check ((select private.is_admin()));

-- The tracker is staff-only. Replace its legacy grants to every signed-in account.
drop policy "Authenticated users can delete public records requests" on public.public_records_requests;
drop policy "Authenticated users can insert public records requests" on public.public_records_requests;
drop policy "Authenticated users can update public records requests" on public.public_records_requests;
drop policy "Authenticated users can view public records requests" on public.public_records_requests;
create policy "Editors and administrators manage records requests" on public.public_records_requests
  for all to authenticated
  using ((select private.is_editor_or_admin()))
  with check ((select private.is_editor_or_admin()));

-- These maintenance functions are reached by verified server routes, never by a browser RPC.
revoke execute on function public.set_case_recording_access_strategy(uuid, text, uuid)
  from public, anon, authenticated;
grant execute on function public.set_case_recording_access_strategy(uuid, text, uuid) to service_role;

revoke execute on function public.edit_case_image_batch(uuid, uuid[], text, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.edit_case_image_batch(uuid, uuid[], text, boolean, boolean, boolean) to service_role;

-- The Phase B1 disposable database omits the individual purchase subsystem.
-- Where it is installed, gate its existing operator RPC entry point.
do $migration$
begin
  if to_regprocedure('public.case_purchase_admin_context()') is not null then
    execute $definition$
      create or replace function public.case_purchase_admin_context()
      returns uuid language plpgsql security definer set search_path = ''
      as $body$
      declare actor uuid := auth.uid();
      begin
        if auth.role() is distinct from 'authenticated'
           or actor is null
           or private.is_admin() is not true then
          raise exception 'Administrator verification required' using errcode = '42501';
        end if;
        return actor;
      end;
      $body$
    $definition$;
    revoke execute on function public.case_purchase_admin_context() from public, anon;
    grant execute on function public.case_purchase_admin_context() to authenticated;
  end if;
end;
$migration$;

commit;
