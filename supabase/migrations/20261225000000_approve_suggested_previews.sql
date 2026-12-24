begin;

-- One transaction for one or both reviewed suggestions. Keep the existing
-- single-position RPC as the only writer of approval state.
create function public.approve_suggested_previews(
  actor uuid, parent_id uuid, revisions uuid[], expected_recording uuid
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  pending public.photo_teaser_reviews%rowtype;
  candidates uuid[];
  completed integer := 0;
begin
  if coalesce(cardinality(revisions), 0) not between 1 and 2 or
     not exists (select from public.user_roles where user_id = actor and role = 'admin') then
    raise exception 'Review unavailable';
  end if;
  perform 1 from public.cases where id = parent_id for update;
  if not found then raise exception 'Case unavailable'; end if;

  candidates := array(select id from public.case_images
    where case_id = parent_id and upload_pending is false
    order by created_at, id limit 2);
  for pending in select * from public.photo_teaser_reviews
      where case_id = parent_id and not approved and reviewer = actor
        and version = any(revisions) order by slot for update
  loop
    if candidates[pending.slot] is distinct from pending.image_id
       or exists(select from public.photo_teaser_reviews
                 where case_id = parent_id and approved and slot = pending.slot)
       or (pending.slot = 1 and expected_recording is distinct from
          (select id from public.recordings where case_id = parent_id and is_public_teaser)) then
      raise exception 'Preview selection changed';
    end if;
    perform public.review_photo_teaser('approve', actor, pending.image_id, pending.version,
      pending.source_key, pending.source_etag, pending.digest, pending.slot);
    completed := completed + 1;
  end loop;
  if completed <> cardinality(revisions) then raise exception 'Review expired or changed'; end if;
  return completed;
end $$;
revoke all on function public.approve_suggested_previews(uuid,uuid,uuid[],uuid) from public, anon, authenticated;
grant execute on function public.approve_suggested_previews(uuid,uuid,uuid[],uuid) to service_role;
commit;
