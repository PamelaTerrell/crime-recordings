begin;

-- No backfill. A historical archive designation never constitutes approval.
create table public.photo_teaser_reviews (
  version uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  image_id uuid not null references public.case_images(id) on delete cascade,
  reviewer uuid not null,
  source_key text not null check (btrim(source_key) <> ''),
  source_etag text not null check (btrim(source_etag) <> ''),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  approved boolean not null default false,
  approved_at timestamptz,
  check (approved = (approved_at is not null)),
  unique(case_id, approved)
);
alter table public.photo_teaser_reviews enable row level security;
revoke all on public.photo_teaser_reviews from public, anon, authenticated, service_role;
grant select on public.photo_teaser_reviews to service_role;

-- Removing the link invalidates a private derivative. Never delete source evidence.
create function public.invalidate_photo_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'cases' then
    delete from public.photo_teaser_reviews where case_id = old.id;
  else
    delete from public.photo_teaser_reviews where image_id = old.id;
  end if;
  return new;
end $$;
revoke execute on function public.invalidate_photo_review() from public, anon, authenticated;
create trigger invalidate_case_photo_review after update on public.cases
for each row when (old.case_status is distinct from new.case_status or
  old.published_at is distinct from new.published_at)
execute function public.invalidate_photo_review();
create trigger invalidate_source_photo_review after update on public.case_images
for each row when (old.object_key is distinct from new.object_key or
  old.upload_sha256 is distinct from new.upload_sha256 or
  old.case_id is distinct from new.case_id or old.mime_type is distinct from new.mime_type or
  old.is_published is distinct from new.is_published or old.upload_pending is distinct from new.upload_pending or
  old.access_level is distinct from new.access_level or old.is_disturbing is distinct from new.is_disturbing or
  (old.is_public_teaser is true and new.is_public_teaser is not true))
execute function public.invalidate_photo_review();

-- Service-only. The API verifies the authenticated identity and existing staff
-- assurance before supplying the reviewer. Serialize competing changes per case.
create function public.review_photo_teaser(
  action text, actor uuid, target uuid, revision uuid, source text, etag text, fingerprint text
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
  if action = 'withdraw' then
    delete from public.photo_teaser_reviews where case_id = parent.id and image_id = target and approved
      and version = revision returning version into strict v;
    delete from public.photo_teaser_reviews where case_id = parent.id and not approved;
    update public.case_images set is_public_teaser = false where id = target;
    return v;
  end if;
  if parent.case_status is distinct from 'published' or parent.published_at is null
    or not isfinite(parent.published_at) or parent.published_at > now()
    or photo.is_published is not true or photo.upload_pending is not false
    or photo.object_key is distinct from source or photo.is_disturbing is null
    or photo.access_level is null or photo.access_level not in ('member','public') then
    raise exception 'Unavailable source';
  end if;
  if action = 'preview' then
    delete from public.photo_teaser_reviews where case_id = parent.id and not approved;
    insert into public.photo_teaser_reviews(case_id,image_id,reviewer,source_key,source_etag,digest)
    values(parent.id,target,actor,source,etag,fingerprint) returning version into v;
    return v;
  elsif action = 'approve' then
    -- Existing exclusivity trigger clears any previous image or recording designation.
    update public.case_images set is_public_teaser = true where id = target;
    delete from public.photo_teaser_reviews where case_id = parent.id and approved;
    update public.photo_teaser_reviews set approved = true, approved_at = now()
      where case_id = parent.id and image_id = target and reviewer = actor and not approved
        and version = revision and digest = fingerprint and source_key = source and source_etag = etag
        and created_at > now() - interval '15 minutes'
      returning version into strict v;
    return v;
  end if;
  raise exception 'Invalid review action';
end $$;
revoke all on function public.review_photo_teaser(text,uuid,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.review_photo_teaser(text,uuid,uuid,uuid,text,text,text) to service_role;
commit;
