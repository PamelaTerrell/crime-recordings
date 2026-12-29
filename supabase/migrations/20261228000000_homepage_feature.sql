begin;

-- Only the server may read candidates or write the singleton.
create view public.homepage_videos with (security_barrier = true) as
select r.id, r.case_id, r.title, c.slug, c.title as case_title,
       nullif(btrim(r.thumbnail_object_key), '') is not null as has_thumbnail
from public.recordings r join public.cases c on c.id = r.case_id
where c.case_status = 'published' and c.published_at <= now()
  and r.is_published and r.access_level = 'public'
  and r.mime_type like 'video/_%' and nullif(btrim(r.full_object_key), '') is not null;

create table public.homepage_feature (
  singleton boolean primary key default true check (singleton),
  recording_id uuid not null references public.recordings(id) on delete cascade,
  heading text check (length(heading) <= 120),
  description text check (length(description) <= 1000)
);
alter table public.homepage_feature enable row level security;
revoke all on public.homepage_feature, public.homepage_videos from public, anon, authenticated;
grant select on public.homepage_videos to service_role;
grant select, insert, update, delete on public.homepage_feature to service_role;

create function public.validate_homepage_feature() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select from public.homepage_videos where id = new.recording_id) then
    raise exception 'Video is no longer public' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function public.validate_homepage_feature() from public, anon, authenticated;
create trigger validate_homepage_feature before insert or update on public.homepage_feature
for each row execute function public.validate_homepage_feature();

-- Pin the live preview. Abort the entire migration if it has changed access or parent.
do $$
begin
  insert into public.homepage_feature (recording_id)
  select id from public.homepage_videos
  where id = 'f69c264d-2685-40c8-be15-ebc430232175' and case_id = '8b0aebd0-f1e5-4986-807b-5a2397fce57b' and has_thumbnail;
  if not found then
    raise exception 'Verify the Mackenzie Shirilla recording before migrating';
  end if;
end;
$$;
commit;
