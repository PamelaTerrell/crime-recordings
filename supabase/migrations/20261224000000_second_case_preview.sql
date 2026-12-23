begin;

-- Only previously reviewed derivatives inherit the primary position.
alter table public.photo_teaser_reviews
  add column slot smallint not null default 1 check (slot in (1,2)),
  drop constraint photo_teaser_reviews_case_id_approved_key,
  add unique (case_id, slot, approved);
create unique index one_approved_position_per_photo
  on public.photo_teaser_reviews(image_id) where approved;

-- A recording or a different primary can replace the archive designation.
-- Only a source change invalidates the independent case-only position.
create function public.invalidate_archive_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.photo_teaser_reviews where image_id = old.id and slot = 1;
  return new;
end $$;
revoke execute on function public.invalidate_archive_review() from public, anon, authenticated;
drop trigger invalidate_source_photo_review on public.case_images;
create trigger invalidate_archive_photo_review after update on public.case_images
for each row when (old.is_public_teaser is true and new.is_public_teaser is not true)
execute function public.invalidate_archive_review();

create trigger invalidate_source_photo_review after update on public.case_images
for each row when (old.object_key is distinct from new.object_key or
  old.upload_sha256 is distinct from new.upload_sha256 or
  old.case_id is distinct from new.case_id or old.mime_type is distinct from new.mime_type or
  old.is_published is distinct from new.is_published or old.upload_pending is distinct from new.upload_pending or
  old.access_level is distinct from new.access_level or old.is_disturbing is distinct from new.is_disturbing)
execute function public.invalidate_photo_review();

-- Service-only. The API verifies the authenticated identity and existing staff
-- assurance before supplying the reviewer. Serialize competing changes per case.
drop function public.review_photo_teaser(text,uuid,uuid,uuid,text,text,text);
create function public.review_photo_teaser(
  action text, actor uuid, target uuid, revision uuid, source text, etag text, fingerprint text, position_id integer default 1
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  photo public.case_images%rowtype;
  parent public.cases%rowtype;
  v uuid;
begin
  if not exists (select 1 from public.user_roles where user_id = actor and role = 'admin') then
    raise exception 'Administrator required';
  end if;
  select * into strict parent from public.cases
    where id = (select case_id from public.case_images where id = target) for update;
  select * into strict photo from public.case_images where id = target and case_id = parent.id for update;
  if position_id is null or position_id not in (1,2) then
    raise exception 'Invalid preview position';
  end if;
  if action = 'withdraw' then
    delete from public.photo_teaser_reviews where case_id = parent.id and slot = position_id and image_id = target and approved
      and version = revision returning version into strict v;
    delete from public.photo_teaser_reviews where case_id = parent.id and slot = position_id and not approved;
    if position_id = 1 then
      update public.case_images set is_public_teaser = false where id = target;
    end if;
    return v;
  end if;
  if parent.case_status is distinct from 'published' or parent.published_at is null
    or not isfinite(parent.published_at) or parent.published_at > now()
    or photo.is_published is not true or photo.upload_pending is not false
    or photo.object_key is distinct from source or photo.is_disturbing is null
    or photo.access_level is null or photo.access_level not in ('member','public') then
    raise exception 'Unavailable source';
  end if;
  if exists(select 1 from public.photo_teaser_reviews where image_id = target
            and approved and slot <> position_id) then
    raise exception 'This photograph already occupies another position';
  end if;
  if action = 'preview' then
    delete from public.photo_teaser_reviews where case_id = parent.id and slot = position_id and not approved;
    insert into public.photo_teaser_reviews(slot,case_id,image_id,reviewer,source_key,source_etag,digest)
    values(position_id,parent.id,target,actor,source,etag,fingerprint) returning version into v;
    return v;
  elsif action = 'approve' then
    -- Existing exclusivity trigger clears any previous image or recording designation.
    if position_id = 1 then
      update public.case_images set is_public_teaser = true where id = target;
    elsif photo.is_public_teaser is true then
      -- A legacy, unreviewed designation must never promote a case-only copy.
      update public.case_images set is_public_teaser = false where id = target;
    end if;
    delete from public.photo_teaser_reviews where case_id = parent.id and slot = position_id and approved;
    update public.photo_teaser_reviews set approved = true, approved_at = now()
      where case_id = parent.id and slot = position_id and image_id = target and reviewer = actor and not approved
        and version = revision and digest = fingerprint and source_key = source and source_etag = etag
        and created_at > now() - interval '15 minutes'
      returning version into strict v;
    return v;
  end if;
  raise exception 'Invalid review action';
end $$;
revoke all on function public.review_photo_teaser(text,uuid,uuid,uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.review_photo_teaser(text,uuid,uuid,uuid,text,text,text,integer) to service_role;
commit;
